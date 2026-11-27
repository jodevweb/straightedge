// The dev server: esbuild in watch mode, the app served at "/", state-preserving reload, error overlay.
//
//   const server = await startDevServer({ root: ROOT, appDir: "examples/todo", port: 5180, proxies: [] });
//   console.log(server.url);   // http://localhost:5180/
//   await server.close();      // stops esbuild, tsc and the HTTP server
//
// What is served, in this order:
//   /__straightedge/events      server-sent events for the dev client (reload, css, problems, hello)
//   /__straightedge/client.js   the dev client (tools/dev/client.ts), injected into every HTML page
//   <proxy prefixes>            forwarded to another server (--proxy /api=http://127.0.0.1:5190)
//   /main.js, /main.js.map      the bundle, from memory (the last one that built)
//   anything else               static files of appDir; an unknown path without extension → appDir/index.html

import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { bundleOptions, findEntry } from "./bundle.ts";
import { checkArchitectureOf, watchTypes } from "./checks.ts";
import { displayPath, formatProblems } from "./problems.ts";
import type { Problem, ProblemSource } from "./problems.ts";
import { forward, matchesPrefix } from "./proxy.ts";
import type { ProxyRule } from "./proxy.ts";
import { serveStatic } from "./static.ts";

export interface DevServerOptions {
  /** The repository root (the folder with package.json and tsconfig.json). */
  readonly root: string;
  /** The app folder: index.html, main.tsx or main.ts, features/. */
  readonly appDir: string;
  /** 0 = any free port. */
  readonly port: number;
  readonly proxies: readonly ProxyRule[];
  /** Folders outside the app that its features may import (code shared with a server), as in scripts/check.ts. */
  readonly shared?: readonly string[];
  /** Run tsc --watch and the architecture checker (default true; tests turn them off for speed). */
  readonly checks?: boolean;
  /** Called with every terminal message (default console.log). */
  readonly log?: (message: string) => void;
}

export interface DevServer {
  readonly port: number;
  readonly url: string;
  readonly close: () => Promise<void>;
}

const CLIENT_SOURCE = fileURLToPath(new URL("./client.ts", import.meta.url));
const CLIENT_TAG = '<script src="/__straightedge/client.js"></script>';

/** Adds the dev client as the first script of the page, so it runs before the app. */
export function injectClient(html: string): string {
  const head = /<head[^>]*>/i.exec(html);
  if (head === null) return `${CLIENT_TAG}\n${html}`;
  const at = head.index + head[0].length;
  return `${html.slice(0, at)}\n    ${CLIENT_TAG}${html.slice(at)}`;
}

export async function startDevServer(options: DevServerOptions): Promise<DevServer> {
  const root = resolve(options.root);
  const appDir = resolve(root, options.appDir);
  const log = options.log ?? ((message: string) => console.log(message));
  const entry = findEntry(appDir);
  const bootId = String(Date.now());

  // --- Server-sent events -------------------------------------------------------------------------------------
  const clients = new Set<ServerResponse>();
  const send = (event: string, data: string): void => {
    const frame = `event: ${event}\ndata: ${data.replace(/\n/g, "\ndata: ")}\n\n`;
    for (const client of clients) client.write(frame);
  };

  // --- Problems ---------------------------------------------------------------------------------------------------
  const problems: Record<ProblemSource, Problem[]> = { typescript: [], architecture: [], bundle: [] };
  const allProblems = (): Problem[] => [...problems.bundle, ...problems.typescript, ...problems.architecture];
  let lastSent = "[]";
  const setProblems = (source: ProblemSource, list: Problem[]): void => {
    problems[source] = list;
    const json = JSON.stringify(allProblems());
    if (json === lastSent) return;
    lastSent = json;
    const current = allProblems();
    log(current.length === 0 ? "✔ No problems." : `${current.length} problem(s):\n${formatProblems(current)}`);
    send("problems", json);
  };

  // --- Bundle (esbuild, incremental, its own watch mode) ----------------------------------------------------------
  let bundle: { js: Uint8Array; map: Uint8Array } | null = null;
  let startup = true;
  let firstBuild: () => void = () => {};
  const firstBuildDone = new Promise<void>((done) => (firstBuild = done));
  const architecture = architectureRunner(root, appDir, options.shared ?? [], options.checks !== false, (list) =>
    setProblems("architecture", list)
  );
  const context = await esbuild.context({
    ...bundleOptions(entry, "development", join(root, ".tmp", "dev")),
    write: false,
    plugins: [
      {
        name: "straightedge-dev",
        setup(build) {
          build.onEnd((result) => {
            if (result.errors.length > 0) {
              // The last good bundle stays served.
              setProblems("bundle", result.errors.map((message) => bundleProblem(root, message)));
            } else {
              const js = result.outputFiles?.find((file) => file.path.endsWith(".js"));
              const map = result.outputFiles?.find((file) => file.path.endsWith(".js.map"));
              // No reload on the startup build, nor when the output is the same (e.g. only a type changed).
              // After a startup build that failed, the page has no app yet: the first good bundle reloads it.
              const changed =
                !startup &&
                js !== undefined &&
                (bundle === null || Buffer.compare(Buffer.from(bundle.js), Buffer.from(js.contents)) !== 0);
              if (js !== undefined) bundle = { js: js.contents, map: map?.contents ?? new Uint8Array() };
              setProblems("bundle", []);
              if (changed) {
                log("↻ Rebuilt, reloading the page (stores keep their state).");
                send("reload", "");
              }
              architecture.run();
            }
            startup = false;
            firstBuild();
          });
        },
      },
    ],
  });
  await context.watch();
  await firstBuildDone;

  // --- The other checks -------------------------------------------------------------------------------------------
  const stopTypes = options.checks === false ? () => {} : watchTypes(root, appDir, (list) => {
        setProblems("typescript", list);
        // A file outside the bundle (not imported yet) changes no bundle, but tsc sees it: check it too.
        architecture.run();
      });

  // CSS and HTML are not in the bundle: watched here. A stylesheet is swapped, a page reloads.
  // fs.watch reports one save several times: events for the same file within 100 ms count once.
  let fileWatcher: FSWatcher | null = null;
  const recent = new Map<string, ReturnType<typeof setTimeout>>();
  try {
    fileWatcher = watch(appDir, { recursive: true }, (_event, file) => {
      if (file === null) return;
      const extension = extname(file);
      if (extension !== ".css" && extension !== ".html") return;
      clearTimeout(recent.get(file));
      recent.set(
        file,
        setTimeout(() => {
          recent.delete(file);
          if (extension === ".css") send("css", `/${file.split("\\").join("/")}`);
          else send("reload", "");
        }, 100)
      );
    });
  } catch {
    log("[straightedge] Could not watch the app's CSS and HTML files: reload the page by hand after editing them.");
  }

  // --- HTTP ---------------------------------------------------------------------------------------------------------
  const clientScript = await bundleClient();
  const server: Server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (!response.headersSent) response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      response.end(`[straightedge] Dev server error: ${String(error)}`);
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://localhost");
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Malformed URL.");
      return;
    }
    if (path === "/__straightedge/events") {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      response.write(`event: hello\ndata: ${bootId}\n\n`);
      response.write(`event: problems\ndata: ${JSON.stringify(allProblems())}\n\n`);
      clients.add(response);
      request.on("close", () => clients.delete(response));
      return;
    }
    if (path === "/__straightedge/client.js") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
      response.end(clientScript);
      return;
    }
    const rule = options.proxies.find((candidate) => matchesPrefix(candidate.prefix, path));
    if (rule !== undefined) {
      forward(rule, request, response);
      return;
    }
    if (path === "/main.js" || path === "/main.js.map") {
      if (bundle === null) {
        response.writeHead(503, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
        response.end('console.error("[straightedge] The bundle has errors (see the overlay or the terminal): fix them, the page reloads by itself.");');
        return;
      }
      const isMap = path.endsWith(".map");
      response.writeHead(200, {
        "Content-Type": isMap ? "application/json; charset=utf-8" : "text/javascript; charset=utf-8",
        "Cache-Control": "no-store",
      });
      response.end(isMap ? bundle.map : bundle.js);
      return;
    }
    await serveStatic(appDir, path, response, { transformHtml: injectClient });
  }

  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(options.port, "127.0.0.1", () => {
        server.off("error", rejectListen);
        resolveListen();
      });
    });
  } catch (error) {
    await context.dispose();
    stopTypes();
    architecture.stop();
    fileWatcher?.close();
    throw error;
  }
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : options.port;

  return {
    port,
    url: `http://localhost:${port}/`,
    close: async () => {
      stopTypes();
      architecture.stop();
      fileWatcher?.close();
      for (const timer of recent.values()) clearTimeout(timer);
      for (const client of clients) client.end();
      clients.clear();
      await context.dispose();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

function bundleProblem(root: string, message: esbuild.Message): Problem {
  const location = message.location;
  if (location === null) return { source: "bundle", file: "(bundle)", message: message.text };
  return {
    source: "bundle",
    file: displayPath(root, location.file),
    line: location.line,
    column: location.column + 1,
    message: `${message.text}\n${location.lineText}`,
  };
}

/** One architecture check at a time; a request during a run schedules exactly one more run. */
function architectureRunner(
  root: string,
  appDir: string,
  shared: readonly string[],
  enabled: boolean,
  onResult: (problems: Problem[]) => void
) {
  let running = false;
  let again = false;
  let stopped = false;
  const run = (): void => {
    if (!enabled || stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    void checkArchitectureOf(root, appDir, shared).then((list) => {
      running = false;
      if (stopped) return;
      onResult(list);
      if (again) {
        again = false;
        run();
      }
    });
  };
  return { run, stop: () => (stopped = true) };
}

async function bundleClient(): Promise<string> {
  const result = await esbuild.build({
    entryPoints: [CLIENT_SOURCE],
    bundle: true,
    format: "iife",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });
  const output = result.outputFiles[0];
  if (output === undefined) throw new Error(`[straightedge] Could not bundle the dev client (${basename(CLIENT_SOURCE)}).`);
  return output.text;
}
