// Checks the architecture of an app. Run by npm test (on examples/todo).
//
//   node scripts/check.ts                                   examples/todo
//   node scripts/check.ts examples/tracker/client --shared examples/tracker/shared
//
// --shared <dir> (repeatable): a directory outside the app that the app may import (API definitions and schemas
// shared with the server). Paths are relative to the current directory.

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkArchitecture, formatViolations } from "../tools/architecture.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const USAGE = "Usage: node scripts/check.ts [appDir] [--shared dir]...";

function fail(message: string): never {
  console.error(`✖ ${message}\n${USAGE}`);
  process.exit(1);
}

const args = process.argv.slice(2);
let app: string | undefined;
const shared: string[] = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--shared") {
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) fail("--shared expects a directory.");
    shared.push(resolve(value));
  } else if (arg?.startsWith("--")) fail(`unknown option: ${arg}.`);
  else if (app === undefined) app = arg;
  else fail(`one app at a time (got "${app}" then "${arg}").`);
}
app ??= "examples/todo";

const { violations, features } = await checkArchitecture(resolve(app), ROOT, { shared });
if (violations.length === 0) {
  const graph = features
    .map((feature) => `${feature.name}${feature.dependsOn.length > 0 ? ` → ${feature.dependsOn.join(", ")}` : ""}`)
    .join("; ");
  console.log(`✔ Architecture of ${app}: ${features.length} features, no violations. (${graph})`);
} else {
  console.error(`Architecture of ${app}: ${violations.length} violation(s)\n${formatViolations(violations)}`);
  process.exitCode = 1;
}
