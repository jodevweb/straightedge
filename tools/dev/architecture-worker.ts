// Runs the architecture checker once, in its own process, and prints the violations as JSON.
// Usage (by tools/dev/checks.ts): node tools/dev/architecture-worker.ts <appDir> <frameworkRoot> [sharedDir]...

import { checkArchitecture } from "../architecture.ts";
import { ARCHITECTURE_MARKER } from "./checks.ts";

const [appDir, frameworkRoot, ...shared] = process.argv.slice(2);
if (appDir === undefined || frameworkRoot === undefined) {
  console.error("[straightedge] architecture-worker: missing arguments. Fix: node architecture-worker.ts <appDir> <root>");
  process.exit(2);
}
const { violations } = await checkArchitecture(appDir, frameworkRoot, { shared });
process.stdout.write(`\n${ARCHITECTURE_MARKER}${JSON.stringify(violations)}`);
