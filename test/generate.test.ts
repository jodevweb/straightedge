import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFeature, validateOptions } from "../tools/generate.ts";
import { checkArchitecture } from "../tools/architecture.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
// Inside the repo (under rootDir), but outside the folders checked by npm test. Deleted at the end.
const TMP = join(ROOT, ".tmp", "generate-test"); // its own folder: other tests use .tmp too
after(() => rm(TMP, { recursive: true, force: true }));

async function emptyApp(): Promise<string> {
  await mkdir(TMP, { recursive: true });
  const app = await mkdtemp(join(TMP, "app-"));
  await mkdir(join(app, "features"));
  return app;
}

test("a generated feature follows the architecture, with or without store and components", async () => {
  const app = await emptyApp();
  await writeFeature(app, { name: "empty", store: false, components: [] });
  await writeFeature(app, { name: "user-profile", store: true, components: ["ProfileCard", "ProfileMenu"] });
  const { violations, features } = await checkArchitecture(app, ROOT);
  assert.deepEqual(violations, []);
  const profile = features.find((feature) => feature.name === "user-profile");
  assert.deepEqual(profile?.components.map((contract) => contract.name), ["ProfileCard", "ProfileMenu"]);
  assert.deepEqual(profile?.stores.map((store) => store.name), ["user-profile"]);
  assert.deepEqual(profile?.exported, ["component ProfileCard", "component ProfileMenu"]);
});

test("a generated feature passes the TypeScript compiler in strict mode", async () => {
  const app = await emptyApp();
  await writeFeature(app, { name: "complete", store: true, components: ["CompleteView"] });
  await writeFile(
    join(app, "tsconfig.json"),
    JSON.stringify({ extends: join(ROOT, "tsconfig.json"), compilerOptions: { noEmit: true }, include: ["."] })
  );
  const tsc = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc");
  const result = spawnSync(process.execPath, [tsc, "-p", app], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("the generator never overwrites an existing feature", async () => {
  const app = await emptyApp();
  await writeFeature(app, { name: "unique", store: false, components: [] });
  const before = await readFile(join(app, "features", "unique", "feature.ts"), "utf8");
  await assert.rejects(writeFeature(app, { name: "unique", store: true, components: [] }), /already exists.*Fix:/);
  assert.equal(await readFile(join(app, "features", "unique", "feature.ts"), "utf8"), before);
});

test("invalid names are rejected, with the fix", () => {
  assert.match(validateOptions({ name: "Profile", store: false, components: [] }).join(), /lowercase/);
  assert.match(validateOptions({ name: "ok", store: false, components: ["card"] }).join(), /PascalCase/);
  assert.match(validateOptions({ name: "ok", store: false, components: ["Card", "Card"] }).join(), /twice/);
  assert.deepEqual(validateOptions({ name: "user-profile", store: true, components: ["Card"] }), []);
});
