// Starts the Tracker server.
//
//   node examples/tracker/server/main.ts                               # apis on http://127.0.0.1:5190/api
//   node examples/tracker/server/main.ts --static dist-app/tracker     # production: also serves the built client
//   node examples/tracker/server/main.ts --reset                       # back to the demo data
//   node examples/tracker/server/main.ts --port 0 --db .tmp/t.db       # any free port, another database file
//
// The session secret comes from TRACKER_SECRET (at least 32 characters); without it, a development secret is
// used and this says so. The assembly itself is createTrackerServer() in app.ts (tests use it too).

import path from "node:path";
import { parseArgs } from "node:util";
import { DEV_SECRET, createTrackerServer } from "./app.ts";

const DEFAULT_DB = path.join(import.meta.dirname, "data", "tracker.db");
const USAGE = "Usage: node examples/tracker/server/main.ts [--port 5190] [--static dist-app/tracker] [--reset] [--db path]";

function readArgs(): { port: number; staticDir: string | undefined; reset: boolean; dbPath: string } {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        port: { type: "string", default: "5190" },
        static: { type: "string" },
        reset: { type: "boolean", default: false },
        db: { type: "string", default: DEFAULT_DB },
      },
    }));
  } catch (error) {
    throw new Error(`[tracker] ${error instanceof Error ? error.message : String(error)}\nFix: ${USAGE}`);
  }
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`[tracker] --port ${values.port} is not a port number. Fix: use 0 to 65535 (0 = any free port).`);
  }
  return { port, staticDir: values.static, reset: values.reset, dbPath: values.db };
}

async function main(): Promise<void> {
  const args = readArgs();
  const envSecret = process.env["TRACKER_SECRET"];
  if (envSecret === undefined || envSecret === "") {
    console.log("[tracker] TRACKER_SECRET is not set: using the development secret (fine on this machine, never in production).");
  }
  const tracker = createTrackerServer({
    dbPath: args.dbPath,
    reset: args.reset,
    secret: envSecret === undefined || envSecret === "" ? DEV_SECRET : envSecret,
    ...(args.staticDir === undefined ? {} : { staticDir: args.staticDir }),
  });
  const { url } = await tracker.listen({ port: args.port });
  console.log(`[tracker] database: ${args.dbPath === ":memory:" ? "in memory" : path.resolve(args.dbPath)}${args.reset ? " (reset)" : ""}`);
  console.log(
    args.staticDir === undefined
      ? `[tracker] apis on ${url}/api (no --static: run the client's dev server, or build it and pass --static)`
      : `[tracker] Tracker on ${url}`,
  );

  const stop = (): void => {
    console.log("[tracker] stopping...");
    void tracker.close().then(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
