// Dev server: bundles the app with esbuild on every change, reloads the page keeping the stores' state,
// shows type errors, architecture violations and bundle errors in an overlay.
//
//   node scripts/dev.ts [appDir=examples/todo] [--port 5180] [--proxy /api=http://127.0.0.1:5190]... [--shared dir]...
//   npm run dev -- examples/todo --port 5181
//
// The app is served at the root: http://localhost:5180/ (see tools/dev/server.ts).

import { fileURLToPath } from "node:url";
import { startDevServer } from "../tools/dev/server.ts";
import { parseProxyRule } from "../tools/dev/proxy.ts";
import type { ProxyRule } from "../tools/dev/proxy.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const USAGE = "node scripts/dev.ts [appDir] [--port 5180] [--proxy /api=http://127.0.0.1:5190] [--shared dir]";

let appDir = "examples/todo";
let port = 5180;
const proxies: ProxyRule[] = [];
const shared: string[] = [];
const args = process.argv.slice(2);
try {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === "--port" || arg === "--proxy" || arg === "--shared") {
      const value = args[index + 1];
      if (value === undefined) throw new Error(`[straightedge] ${arg} needs a value. Usage: ${USAGE}`);
      index += 1;
      if (arg === "--proxy") proxies.push(parseProxyRule(value));
      else if (arg === "--shared") shared.push(value);
      else {
        port = Number(value);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          throw new Error(`[straightedge] --port "${value}" is not a port number. Fix: --port 5180`);
        }
      }
    } else if (arg.startsWith("--")) {
      throw new Error(`[straightedge] Unknown option ${arg}. Usage: ${USAGE}`);
    } else {
      appDir = arg;
    }
  }
} catch (error) {
  console.error((error as Error).message);
  process.exit(2);
}

try {
  const server = await startDevServer({ root: ROOT, appDir, port, proxies, shared });
  console.log(`Straightedge dev server: ${server.url}  (app: ${appDir})`);
  for (const rule of proxies) console.log(`  ${rule.prefix} → ${rule.target.origin}`);
  const stop = (): void => {
    void server.close().then(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "EADDRINUSE") {
    console.error(
      `[straightedge] Port ${port} is already in use (is an old dev server still running?). ` +
        `Fix: stop it, or start on another port: node scripts/dev.ts ${appDir} --port ${port + 1}`
    );
  } else {
    console.error((error as Error).message);
  }
  process.exit(1);
}
