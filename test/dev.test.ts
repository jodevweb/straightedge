// The dev server (tools/dev/server.ts) and the production build (tools/build.ts), on examples/todo.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startDevServer, injectClient } from "../tools/dev/server.ts";
import type { DevServer } from "../tools/dev/server.ts";
import { parseProxyRule } from "../tools/dev/proxy.ts";
import { parseTscOutput, TscWatchParser } from "../tools/dev/problems.ts";
import type { Problem } from "../tools/dev/problems.ts";
import { buildApp } from "../tools/build.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

let upstream: Server;
let dev: DevServer;
const logs: string[] = [];

before(async () => {
  // A dummy API: a JSON route and a server-sent events stream that never ends by itself.
  upstream = createServer((request, response) => {
    if (request.url === "/api/events") {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write("data: first\n\n");
      return; // stays open: the dev server must forward the first event without waiting for the end
    }
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ method: request.method, url: request.url, host: request.headers.host, body }));
    });
  });
  await new Promise<void>((done) => upstream.listen(0, "127.0.0.1", done));
  const address = upstream.address();
  const upstreamPort = typeof address === "object" && address !== null ? address.port : 0;
  dev = await startDevServer({
    root: ROOT,
    appDir: "examples/todo",
    port: 0,
    proxies: [parseProxyRule(`/api=http://127.0.0.1:${upstreamPort}`)],
    checks: false,
    log: (message) => void logs.push(message),
  });
});

after(async () => {
  await dev.close();
  upstream.closeAllConnections();
  await new Promise<void>((done) => upstream.close(() => done()));
});

const get = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${dev.port}${path}`, init);

test("a page URL gets index.html with the dev client injected before the app", async () => {
  for (const path of ["/", "/tasks/x"]) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/);
    const html = await response.text();
    const client = html.indexOf('<script src="/__straightedge/client.js"></script>');
    const app = html.indexOf('<script type="module" src="/main.js"></script>');
    assert.ok(client !== -1 && app !== -1 && client < app, `client before app in ${path}`);
  }
});

test("the bundle, its source map and the dev client are served", async () => {
  const bundle = await get("/main.js");
  assert.equal(bundle.status, 200);
  assert.match(bundle.headers.get("content-type") ?? "", /javascript/);
  const code = await bundle.text();
  assert.match(code, /\[straightedge\]/);
  assert.match(code, /sourceMappingURL=main\.js\.map/);
  const map = (await (await get("/main.js.map")).json()) as { sources: string[] };
  assert.ok(map.sources.some((source) => source.endsWith("src/store.ts")));
  const client = await (await get("/__straightedge/client.js")).text();
  assert.match(client, /__STRAIGHTEDGE_RESTORE__/);
  assert.match(client, /\/__straightedge\/events/);
});

test("static files are served from the app folder; a missing file with an extension is a 404", async () => {
  const css = await get("/style.css");
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type") ?? "", /text\/css/);
  assert.equal((await get("/missing.png")).status, 404);
  assert.equal((await get("/tasks/missing.js")).status, 404);
});

test("/api is proxied (method, path, query and body kept)", async () => {
  const response = await get("/api/tasks?done=1", { method: "POST", body: "hello" });
  assert.equal(response.status, 200);
  const echo = (await response.json()) as { method: string; url: string; host: string; body: string };
  assert.equal(echo.method, "POST");
  assert.equal(echo.url, "/api/tasks?done=1");
  assert.equal(echo.body, "hello");
  assert.match(echo.host, /^127\.0\.0\.1:\d+$/);
});

test("a proxied event stream is not buffered", async () => {
  const controller = new AbortController();
  const response = await get("/api/events", { signal: controller.signal });
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const first = await Promise.race([
    reader.read(),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("the first event was buffered")), 2000)),
  ]);
  assert.equal(new TextDecoder().decode(first.value), "data: first\n\n");
  controller.abort();
  await reader.cancel().catch(() => {});
});

test("the event channel says hello and sends the current problems", async () => {
  const controller = new AbortController();
  const response = await get("/__straightedge/events", { signal: controller.signal });
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  let text = "";
  while (!text.includes("event: problems")) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  assert.match(text, /event: hello\ndata: \d+/);
  assert.match(text, /event: problems\ndata: \[\]/);
  controller.abort();
  await reader.cancel().catch(() => {});
});

test("injectClient puts the client first in <head>, or first in the page without one", () => {
  assert.match(injectClient("<html><head><title>x</title></head></html>"), /<head>\n\s+<script src="\/__straightedge\/client\.js"><\/script><title>/);
  assert.match(injectClient("<p>hi</p>"), /^<script src="\/__straightedge\/client\.js"><\/script>\n<p>/);
});

test("parseProxyRule explains a malformed --proxy", () => {
  assert.throws(() => parseProxyRule("/api"), /expected <prefix>=<url>\. Fix: --proxy \/api=http/);
  assert.throws(() => parseProxyRule("/api=nope"), /"nope" is not a URL/);
  assert.deepEqual(parseProxyRule("/api/=http://127.0.0.1:1").prefix, "/api");
});

test("tsc output is parsed into problems, per compilation in watch mode", () => {
  const output = [
    "02:59:10 PM - Starting compilation in watch mode...",
    "",
    "examples/todo/a.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.",
    "  The expected type comes from here.",
    "02:59:10 PM - Found 1 error. Watching for file changes.",
    "02:59:13 PM - File change detected. Starting incremental compilation...",
    "02:59:13 PM - Found 0 errors. Watching for file changes.",
    "",
  ].join("\r\n");
  const results: Problem[][] = [];
  const parser = new TscWatchParser(ROOT, (problems) => results.push(problems));
  // Split anywhere: chunks do not follow lines.
  parser.push(output.slice(0, 50));
  parser.push(output.slice(50));
  assert.equal(results.length, 2);
  assert.deepEqual(results[0], [
    {
      source: "typescript",
      file: "examples/todo/a.ts",
      line: 1,
      column: 7,
      message: "TS2322: Type 'string' is not assignable to type 'number'.\nThe expected type comes from here.",
    },
  ]);
  assert.deepEqual(results[1], []);
  assert.deepEqual(parseTscOutput(ROOT, ""), []);
});

test("production build of examples/todo: hashed bundle, rewritten index.html, static files", async () => {
  // Outside the repository's .tmp/ (other tests delete it while running in parallel).
  const out = join(await mkdtemp(join(tmpdir(), "straightedge-build-")), "todo");
  try {
    const result = await buildApp({ root: ROOT, appDir: "examples/todo", outDir: out });
    assert.ok(result.ok, result.ok ? "" : JSON.stringify(result.problems, null, 2));
    assert.match(result.bundle, /^main-[A-Z0-9]{8}\.js$/);
    const files = await readdir(out);
    assert.ok(files.includes(result.bundle));
    assert.ok(files.includes(`${result.bundle}.map`));
    assert.ok(files.includes("style.css"));
    assert.ok(!files.some((file) => file.endsWith(".ts") || file.endsWith(".tsx")), "no sources copied");
    assert.ok(!existsSync(join(out, "features")), "no source folders copied");
    const html = await readFile(join(out, "index.html"), "utf8");
    assert.match(html, new RegExp(`<script type="module" src="/${result.bundle.replace(".", "\\.")}"></script>`));
    assert.doesNotMatch(html, /__straightedge/);
    const code = await readFile(join(out, result.bundle), "utf8");
    assert.doesNotMatch(code, /__STRAIGHTEDGE_DEV__|sourceMappingURL/, "dev code and map comment removed");
    assert.ok(result.files.every((file) => file.bytes > 0 && file.gzipBytes > 0));
    // A second build into the same folder is allowed (it carries the marker file).
    assert.ok((await buildApp({ root: ROOT, appDir: "examples/todo", outDir: out })).ok);
  } finally {
    await rm(join(out, ".."), { recursive: true, force: true });
  }
});

test("the build refuses an output folder that overlaps the app or holds foreign files", async () => {
  const inside = await buildApp({ root: ROOT, appDir: "examples/todo", outDir: "examples/todo/dist" });
  assert.equal(inside.ok, false);
  assert.match(inside.ok ? "" : (inside.problems[0]?.message ?? ""), /overlaps/);
  const foreign = await buildApp({ root: ROOT, appDir: "examples/todo", outDir: "scripts" });
  assert.equal(foreign.ok, false);
  assert.match(foreign.ok ? "" : (foreign.problems[0]?.fix ?? ""), /delete or empty that folder yourself/);
});
