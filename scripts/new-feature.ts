// Creates a feature from the correct template, then checks the architecture.
//
//   npm run new:feature -- <name> [--store] [--component ComponentName]... [--app examples/todo] [--shared dir]...

import { fileURLToPath } from "node:url";
import { relative, resolve } from "node:path";
import { writeFeature } from "../tools/generate.ts";
import { checkArchitecture, formatViolations } from "../tools/architecture.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const USAGE = "Usage: npm run new:feature -- <name> [--store] [--component ComponentName]... [--app examples/todo] [--shared dir]...";

function fail(message: string): never {
  console.error(`✖ ${message}\n${USAGE}`);
  process.exit(1);
}

const args = process.argv.slice(2);
let name: string | undefined;
let store = false;
let app = "examples/todo";
const components: string[] = [];
const shared: string[] = []; // as in scripts/check.ts: directories outside the app that it may import
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--store") store = true;
  else if (arg === "--component" || arg === "--app" || arg === "--shared") {
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) fail(`${arg} expects a value.`);
    if (arg === "--component") components.push(value);
    else if (arg === "--shared") shared.push(resolve(ROOT, value));
    else app = value;
  } else if (arg?.startsWith("--")) fail(`unknown option: ${arg}.`);
  else if (name === undefined) name = arg;
  else fail(`one feature name at a time (got "${name}" then "${arg}").`);
}
if (name === undefined) fail("the feature name is missing.");

const appRoot = `${ROOT}/${app}`;
let written: string[];
try {
  written = await writeFeature(appRoot, { name, store, components });
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

console.log(`✔ Feature "${name}" created:`);
for (const path of written) console.log(`    ${relative(ROOT, path).split("\\").join("/")}`);

const { violations } = await checkArchitecture(appRoot, ROOT, { shared });
if (violations.length > 0) {
  console.error(`✖ The architecture of ${app} has violations:\n${formatViolations(violations)}`);
  process.exit(1);
}
console.log(`✔ Architecture of ${app}: no violations.`);
console.log(
  [
    "",
    "Next:",
    `  1. Fill in store.ts, styles.ts and the components.`,
    `  2. If it uses another feature: import its index.ts and add it to dependsOn.`,
    `  3. To display it: import it in ${app}/main.tsx (import { ... } from "./features/${name}/index.ts").`,
    "  4. npm test",
  ].join("\n")
);
