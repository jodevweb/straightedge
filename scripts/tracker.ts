// Runs Tracker, the full-stack example, in one command.
//
//   npm run tracker:dev   → API server on 5190 + dev server on 5180 (proxy /api → 5190, reload keeping state)
//   npm run tracker       → production: builds the client, then the API server serves it on 5190
//
// Options: --port <client port, dev only> --api-port <server port> --reset (reseed the database).
// Stopping this script (Ctrl+C) stops both processes.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const USAGE = "node scripts/tracker.ts [dev] [--port 5180] [--api-port 5190] [--reset]";

const args = process.argv.slice(2);
const dev = args[0] === "dev";
let clientPort = 5180;
let apiPort = 5190;
let reset = false;
for (let index = dev ? 1 : 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === "--reset") reset = true;
  else if (arg === "--port" || arg === "--api-port") {
    const value = Number(args[index + 1]);
    index += 1;
    if (!Number.isInteger(value) || value <= 0 || value > 65535) {
      console.error(`[straightedge] ${arg} needs a port number. Usage: ${USAGE}`);
      process.exit(2);
    }
    if (arg === "--port") clientPort = value;
    else apiPort = value;
  } else {
    console.error(`[straightedge] Unknown option ${arg}. Usage: ${USAGE}`);
    process.exit(2);
  }
}

const children: ChildProcess[] = [];
function run(script: string, scriptArgs: readonly string[]): ChildProcess {
  const child = spawn(process.execPath, [script, ...scriptArgs], { cwd: ROOT, stdio: "inherit" });
  children.push(child);
  // One process gone: stop the other, so nothing keeps a port busy.
  child.on("exit", (code) => stopAll(code ?? 0));
  return child;
}

let stopping = false;
function stopAll(code: number): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill();
  process.exitCode = code;
}
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

const serverArgs = ["--port", String(apiPort), ...(reset ? ["--reset"] : [])];

if (dev) {
  run("examples/tracker/server/main.ts", serverArgs);
  run("scripts/dev.ts", [
    "examples/tracker/client",
    "--port", String(clientPort),
    "--proxy", `/api=http://127.0.0.1:${apiPort}`,
    "--shared", "examples/tracker/shared",
  ]);
} else {
  const build = spawn(
    process.execPath,
    ["scripts/build-app.ts", "examples/tracker/client", "--out", "dist-app/tracker", "--shared", "examples/tracker/shared"],
    { cwd: ROOT, stdio: "inherit" }
  );
  build.on("exit", (code) => {
    if (code !== 0) {
      process.exitCode = code ?? 1;
      return;
    }
    run("examples/tracker/server/main.ts", [...serverArgs, "--static", "dist-app/tracker"]);
  });
}
