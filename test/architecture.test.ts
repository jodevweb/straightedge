import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { checkArchitecture } from "../tools/architecture.ts";
import type { Rule } from "../tools/architecture.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const fixture = (name: string): string => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test("the example follows the architecture", async () => {
  const { violations, features } = await checkArchitecture(fileURLToPath(new URL("../examples/todo", import.meta.url)), ROOT);
  assert.deepEqual(violations, []);
  assert.deepEqual(
    features.map((f) => f.name),
    ["filters", "navigation", "notifications", "pages", "todos", "ui"]
  );
});

test("a dirty app is rejected, rule by rule, with the offending file", async () => {
  const { violations } = await checkArchitecture(fixture("arch-bad"), ROOT, { shared: [fixture("arch-shared")] });
  const found = violations.map((v) => `${v.rule} ${v.file}`).sort();
  const expected: string[] = [
    "framework-internals features/alpha/Widget.tsx", // a .tsx file, factory imported from "straightedge"
    "framework-internals features/alpha/server.ts", // "straightedge/server" in the client app
    "shared-imports ../arch-shared/leak.ts", // node:fs in a shared file (api.ts and rules.ts are clean)
    "global-css global.css", // .card and #app in a global sheet
    "styles features/alpha/styles.ts", // scope "other" in feature alpha
    "styles features/gamma/extra.ts", // defineStyles outside styles.ts
    "hidden-dependency features/beta/feature.ts", // beta imports alpha without declaring it
    "unused-dependency features/beta/feature.ts", // beta declares gamma without using it
    "feature-to-app features/beta/use.ts",
    "outside-app helpers.ts",
    "outside-feature helpers.ts",
    "deep-import features/beta/use.ts",
    "deep-import main.ts",
    "inventory features/alpha/Widget.tsx",
    "inventory features/alpha/Sneaky.ts", // renamed (component as c) and name in 2nd position
    "indirect-call features/alpha/Sneaky.ts", // const make = c
    "dynamic-import features/alpha/Sneaky.ts", // import(path)
    "inventory main.ts", // a component created in the assembly
    "entry-point features/alpha/index.ts", // exports a store besides the feature
    "entry-point features/delta", // no index.ts
    "entry-point features/gamma/index.ts", // name differs from the folder
  ];
  assert.deepEqual(found, expected.sort());

  // Every violation gives a fix.
  for (const violation of violations) assert.ok(violation.fix.length > 10, violation.rule);
  const rules = new Set<Rule>(violations.map((v) => v.rule));
  assert.equal(rules.size, 14);

  const server = violations.find((v) => v.file === "features/alpha/server.ts");
  assert.match(server?.fix ?? "", /server code lives outside the client app/);
});

test("without the shared option, the shared directory is outside the app", async () => {
  const { violations } = await checkArchitecture(fixture("arch-bad"), ROOT);
  assert.ok(violations.some((v) => v.rule === "outside-app" && v.file === "features/beta/use.ts"));
  assert.ok(!violations.some((v) => v.rule === "shared-imports"));
});

test("a shared directory must exist and sit outside the app", async () => {
  await assert.rejects(
    checkArchitecture(fixture("arch-bad"), ROOT, { shared: [fixture("arch-bad/features")] }),
    /overlaps the app.*Fix:/
  );
  await assert.rejects(checkArchitecture(fixture("arch-bad"), ROOT, { shared: [fixture("missing")] }), /does not exist.*Fix:/);
});

test("a cycle between features is rejected before the code is even loaded", async () => {
  const { violations, features } = await checkArchitecture(fixture("arch-cycle"), ROOT);
  assert.equal(violations.length, 1);
  assert.equal(violations[0]!.rule, "cycle");
  assert.match(violations[0]!.message, /ping → pong → ping/);
  assert.deepEqual(features, []);
});
