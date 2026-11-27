// src/server.ts over real HTTP (port 0, Node's fetch and http.request).

import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "../src/schema.ts";
import { defineApi, endpoint, connect } from "../src/api.ts";
import { createServer, ApiError, reject } from "../src/server.ts";
import type { Logger } from "../src/server.ts";

const item = schema.object({ id: schema.string(), name: schema.string() });

const itemsApi = defineApi({
  name: "items",
  endpoints: {
    create: endpoint({ input: schema.object({ name: schema.string({ min: 2 }) }), output: item }),
    get: endpoint({ input: schema.object({ id: schema.string() }), output: item }),
    crash: endpoint({ input: schema.object({}), output: item }),
    broken: endpoint({ input: schema.object({}), output: item }),
    whoami: endpoint({
      input: schema.object({}),
      output: schema.object({ user: schema.string(), client: schema.string(), method: schema.string(), url: schema.string(), agent: schema.string() }),
    }),
  },
  events: { added: schema.object({ id: schema.string() }) },
});

const sessionApi = defineApi({
  name: "session",
  endpoints: {
    signIn: endpoint({ input: schema.object({ user: schema.string() }), output: schema.object({ ok: schema.boolean() }) }),
    me: endpoint({ input: schema.object({}), output: schema.object({ user: schema.optional(schema.string()) }) }),
    signOut: endpoint({ input: schema.object({}), output: schema.object({ ok: schema.boolean() }) }),
  },
});

const SECRET = "a-test-secret-that-is-long-enough-for-hmac";

function capturingLogger(): Logger & { info: (line: string) => void; lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, info: (line) => void lines.push(line), error: (line) => void errors.push(line) };
}

const log = capturingLogger();
const app = createServer({
  log,
  secret: SECRET,
  context: async (request, { cookies }) => ({
    user: cookies.get("session", { signed: true }) ?? request.headers["x-user"] ?? "anonymous",
  }),
});
app.implement(itemsApi, {
  create: async (input, ctx) => {
    const saved = { id: "i1", name: input.name };
    ctx.publish(itemsApi, "added", { id: saved.id });
    return saved;
  },
  get: async (input) => (input.id === "i1" ? { id: "i1", name: "One" } : reject(404, "No item with this id.", { id: "Unknown." })),
  crash: async () => {
    throw new Error("database exploded");
  },
  broken: async () => ({ id: "x" }) as never,
  whoami: async (_input, ctx) => ({
    user: ctx.user,
    client: ctx.clientId ?? "none",
    method: ctx.request.method,
    url: ctx.request.url,
    agent: ctx.request.headers["x-agent"] ?? "none",
  }),
});
app.implement(sessionApi, {
  signIn: async (input, ctx) => {
    ctx.cookies.set("session", input.user, { signed: true, maxAge: 3600 });
    ctx.cookies.set("theme", "dark", { httpOnly: false, sameSite: "Strict", path: "/app" });
    return { ok: true };
  },
  me: async (_input, ctx) => {
    const user = ctx.cookies.get("session", { signed: true });
    return user === undefined ? {} : { user };
  },
  signOut: async (_input, ctx) => {
    ctx.cookies.delete("session");
    return { ok: true };
  },
});

const { url } = await app.listen({ port: 0 });
after(() => app.close());

function post(pathname: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${url}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function rawGet(target: string, pathname: string): Promise<{ status: number; body: string }> {
  // http.request sends the path exactly as written (fetch would normalize "..").
  return new Promise((resolve, rejectRequest) => {
    const request = http.request(`${target}/`, { path: pathname, method: "GET" }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
    });
    request.on("error", rejectRequest);
    request.end();
  });
}

// --- Calls and statuses -----------------------------------------------------------

test("a call answers 200 with the output and logs one line", async () => {
  log.lines.length = 0;
  const response = await post("/api/items/create", { name: "Lamp" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  assert.deepEqual(await response.json(), { id: "i1", name: "Lamp" });
  assert.equal(log.lines.length, 1);
  assert.match(log.lines[0] ?? "", /^items\.create 200 \d+ ms$/);
});

test("unknown endpoint: 404 with the route format", async () => {
  for (const pathname of ["/api/items/nope", "/api/nope/create", "/api/items/create/extra", "/api"]) {
    const response = await post(pathname, {});
    assert.equal(response.status, 404, pathname);
    const body = (await response.json()) as { message: string };
    assert.match(body.message, /Calls are POST \/api\/<api>\/<endpoint> with a JSON body\./);
  }
});

test("wrong method: 405 with Allow", async () => {
  const response = await fetch(`${url}/api/items/create`);
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "POST");
  assert.match(((await response.json()) as { message: string }).message, /only accepts POST \(got GET\)/);
});

test("not JSON: 415", async () => {
  const response = await fetch(`${url}/api/items/create`, { method: "POST", headers: { "content-type": "text/plain" }, body: "hi" });
  assert.equal(response.status, 415);
  assert.match(((await response.json()) as { message: string }).message, /only accepts a JSON body \(content-type: application\/json, got text\/plain\)/);
});

test("body over 1 MB: 413", async () => {
  const response = await post("/api/items/create", JSON.stringify({ name: "x".repeat(1024 * 1024 + 10) }));
  assert.equal(response.status, 413);
  assert.match(((await response.json()) as { message: string }).message, /larger than the limit \(1048576 bytes\)/);
});

test("body over the limit without content-length (streamed): 413", async () => {
  const small = createServer({ log: false, maxBodyBytes: 100 });
  small.implement(sessionApi, { signIn: async () => ({ ok: true }), me: async () => ({}), signOut: async () => ({ ok: true }) });
  const started = await small.listen({ port: 0 });
  try {
    const chunks = [JSON.stringify({ user: "x".repeat(300) })];
    const body = new ReadableStream({
      pull(controller) {
        const next = chunks.shift();
        if (next === undefined) controller.close();
        else controller.enqueue(new TextEncoder().encode(next));
      },
    });
    const response = await fetch(`${started.url}/api/session/signIn`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      duplex: "half",
    } as RequestInit);
    assert.equal(response.status, 413);
  } finally {
    await small.close();
  }
});

test("invalid JSON: 400", async () => {
  const response = await post("/api/items/create", "{ name: ");
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { message: "The request body is not valid JSON.", errors: { "": "The request body is not valid JSON." } });
});

test("invalid input: 400 with the field errors", async () => {
  const response = await post("/api/items/create", { name: "x" });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { message: "Invalid input: name: At least 2 characters.", errors: { name: "At least 2 characters." } });
});

test("ApiError / reject() in a handler: that status and body", async () => {
  const response = await post("/api/items/get", { id: "zz" });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { message: "No item with this id.", errors: { id: "Unknown." } });
  assert.match(log.lines.at(-1) ?? "", /^items\.get 404 \d+ ms$/);
});

test("a crash: 500 'Internal error.' for the client, the stack and the endpoint in the log", async () => {
  log.errors.length = 0;
  const response = await post("/api/items/crash", {});
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { message: "Internal error.", errors: { "": "Internal error." } });
  assert.equal(log.errors.length, 1);
  assert.match(log.errors[0] ?? "", /^\[straightedge\] items\.crash threw:\nError: database exploded\n\s+at /);
});

test("invalid output: 500, and the log names the endpoint and the path", async () => {
  log.errors.length = 0;
  const response = await post("/api/items/broken", {});
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { message: "Internal error.", errors: { "": "Internal error." } });
  assert.match(log.errors[0] ?? "", /^\[straightedge\] the server returned invalid data for items\.broken: name: Required\. Fix:/);
});

test("ctx has the context, the request and the client id", async () => {
  const response = await post("/api/items/whoami", {}, { "x-user": "ada", "x-straightedge-client": "tab-1", "x-agent": "tests" });
  assert.deepEqual(await response.json(), { user: "ada", client: "tab-1", method: "POST", url: "/api/items/whoami", agent: "tests" });
  const anonymous = await post("/api/items/whoami", {}, { "x-straightedge-client": "not a valid id!" });
  assert.deepEqual(await anonymous.json(), { user: "anonymous", client: "none", method: "POST", url: "/api/items/whoami", agent: "none" });
});

test("the client from connect() works against the server", async () => {
  const items = connect(itemsApi, { baseUrl: `${url}/api` });
  assert.deepEqual(await items.get({ id: "i1" }), { id: "i1", name: "One" });
  await assert.rejects(items.get({ id: "zz" }), (error) => error instanceof ApiError && error.status === 404 && error.errors["id"] === "Unknown.");
});

// --- Cookies ----------------------------------------------------------------------

function cookieHeader(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

test("cookies: set, get, delete, with their attributes", async () => {
  const signIn = await post("/api/session/signIn", { user: "ada" });
  const lines = signIn.headers.getSetCookie();
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? "", /^session=ada\.[A-Za-z0-9_-]+; Path=\/; Max-Age=3600; HttpOnly; SameSite=Lax$/);
  assert.equal(lines[1], "theme=dark; Path=/app; SameSite=Strict");

  const cookie = cookieHeader(signIn);
  const me = await post("/api/session/me", {}, { cookie });
  assert.deepEqual(await me.json(), { user: "ada" });
  // The context read it too.
  const who = await post("/api/items/whoami", {}, { cookie });
  assert.equal(((await who.json()) as { user: string }).user, "ada");

  const signOut = await post("/api/session/signOut", {}, { cookie });
  assert.match(signOut.headers.getSetCookie()[0] ?? "", /^session=; Path=\/; Max-Age=0; Expires=Thu, 01 Jan 1970/);
});

test("signed cookies: a changed value or signature is read as undefined", async () => {
  const signIn = await post("/api/session/signIn", { user: "ada" });
  const session = signIn.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  const signature = session.slice(session.lastIndexOf(".") + 1);
  for (const forged of [`session=admin.${signature}`, `session=ada.${signature.slice(0, -2)}xx`, "session=ada", "session=ada."]) {
    const me = await post("/api/session/me", {}, { cookie: forged });
    assert.deepEqual(await me.json(), {}, forged);
  }
  // The untouched cookie still reads back.
  const genuine = await post("/api/session/me", {}, { cookie: session });
  assert.deepEqual(await genuine.json(), { user: "ada" });
});

test("signed cookies need a long secret", async () => {
  assert.throws(() => createServer({ secret: "short" }), /shorter than 32 characters.*Fix:/);
  const noSecret = createServer({ log: capturingLogger() });
  const errors: string[] = [];
  const quiet = createServer({ log: { info: () => {}, error: (line) => void errors.push(line) } });
  quiet.implement(sessionApi, {
    signIn: async (input, ctx) => {
      ctx.cookies.set("session", input.user, { signed: true });
      return { ok: true };
    },
    me: async () => ({}),
    signOut: async () => ({ ok: true }),
  });
  const started = await quiet.listen({ port: 0 });
  try {
    const response = await fetch(`${started.url}/api/session/signIn`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: "ada" }),
    });
    assert.equal(response.status, 500);
    assert.match(errors[0] ?? "", /signed cookies need a secret\. Fix: createServer\(\{ secret/);
  } finally {
    await quiet.close();
    await noSecret.close();
  }
});

// --- implement() and context ---------------------------------------------------------

test("implement() refuses a second implementation, a missing handler and an unknown one", () => {
  const other = createServer({ log: false });
  other.implement(itemsApi, {
    create: async (input) => ({ id: "1", name: input.name }),
    get: async () => ({ id: "1", name: "x" }),
    crash: async () => ({ id: "1", name: "x" }),
    broken: async () => ({ id: "1", name: "x" }),
    whoami: async () => ({ user: "", client: "", method: "", url: "", agent: "" }),
  });
  assert.throws(
    () => other.implement(itemsApi, {} as never),
    /implement\(items\): this api is already implemented on this server\. Fix: call implement\(\) once per api/,
  );
  assert.throws(
    () => other.implement(sessionApi, { signIn: async () => ({ ok: true }) } as never),
    /no handler for session\.me, session\.signOut\. Fix:/,
  );
  assert.throws(
    () =>
      other.implement(sessionApi, {
        signIn: async () => ({ ok: true }),
        me: async () => ({}),
        signOut: async () => ({ ok: true }),
        extra: async () => ({}),
      } as never),
    /"extra" is not an endpoint of this api/,
  );
  assert.throws(() => other.implement({} as never, {} as never), /not an api/);
});

test("context() cannot shadow the request tools", async () => {
  const errors: string[] = [];
  const shadowing = createServer({ log: { info: () => {}, error: (line) => void errors.push(line) }, context: () => ({ cookies: 1 }) });
  shadowing.implement(sessionApi, { signIn: async () => ({ ok: true }), me: async () => ({}), signOut: async () => ({ ok: true }) });
  const started = await shadowing.listen({ port: 0 });
  try {
    const response = await fetch(`${started.url}/api/session/me`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(response.status, 500);
    assert.match(errors[0] ?? "", /context\(\) returned the key "cookies", which ctx already provides/);
  } finally {
    await shadowing.close();
  }
});

test("publish() validates the event", () => {
  assert.throws(() => app.publish(itemsApi, "added", { id: 3 } as never), /does not match the event schema \(id: Required\.\)/);
  assert.throws(() => app.publish(itemsApi, "removed" as never, {} as never), /declares no such event\. Fix: use one of "added"/);
});

// --- Live event stream ----------------------------------------------------------------

test("the event stream is GET text/event-stream and receives published events", async () => {
  const wrongMethod = await fetch(`${url}/api/_events`, { method: "POST" });
  assert.equal(wrongMethod.status, 405);

  const controller = new AbortController();
  const response = await fetch(`${url}/api/_events?client=tab-9`, { signal: controller.signal });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-cache, no-transform");
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let text = "";
  const readUntil = async (needle: string): Promise<void> => {
    while (!text.includes(needle)) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`stream ended before ${needle}`);
      text += decoder.decode(value, { stream: true });
    }
  };
  await readUntil(": connected");
  await post("/api/items/create", { name: "Lamp" }, { "x-straightedge-client": "tab-9" });
  await readUntil("\n\n" + "data:");
  await readUntil('"origin":"tab-9"}\n\n');
  assert.match(text, /data: \{"api":"items","event":"added","data":\{"id":"i1"\},"origin":"tab-9"\}\n\n/);
  controller.abort();
  await reader.cancel().catch(() => {});
});

test("heartbeats keep the stream alive, and close() ends the streams", async () => {
  const fast = createServer({ log: false, heartbeatMs: 20 });
  const started = await fast.listen({ port: 0 });
  const response = await fetch(`${started.url}/api/_events`);
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes(": heartbeat")) text += decoder.decode((await reader.read()).value, { stream: true });
  assert.equal(fast.streamCount(), 1);
  await fast.close();
  assert.equal(fast.streamCount(), 0);
  for (;;) {
    const { done } = await reader.read();
    if (done) break;
  }
  await assert.rejects(fast.listen({ port: 0 }), /this app was closed/);
});

test("close() waits for running calls", async () => {
  const slowApi = defineApi({
    name: "slow",
    endpoints: { wait: endpoint({ input: schema.object({}), output: schema.object({ ok: schema.boolean() }) }) },
  });
  const slow = createServer({ log: false });
  slow.implement(slowApi, { wait: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 150)) });
  const started = await slow.listen({ port: 0 });
  const pending = fetch(`${started.url}/api/slow/wait`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  await new Promise((resolve) => setTimeout(resolve, 30));
  await slow.close();
  const response = await pending;
  assert.deepEqual(await response.json(), { ok: true });
});

// --- Static files -----------------------------------------------------------------

let staticDir = "";
let site: { url: string; app: ReturnType<typeof createServer> } | undefined;

before(async () => {
  const root = mkdtempSync(path.join(tmpdir(), "straightedge-static-"));
  staticDir = path.join(root, "public");
  mkdirSync(path.join(staticDir, "assets"), { recursive: true });
  writeFileSync(path.join(staticDir, "index.html"), "<!doctype html><title>App</title>");
  writeFileSync(path.join(staticDir, "assets", "main-5XKQ2M7A.js"), "console.log(1);");
  writeFileSync(path.join(staticDir, "style.css"), "body{}");
  writeFileSync(path.join(staticDir, "logo.svg"), "<svg/>");
  writeFileSync(path.join(root, "secret.txt"), "top secret");
  const staticApp = createServer({ log: false, static: { dir: staticDir, spa: true } });
  staticApp.implement(sessionApi, { signIn: async () => ({ ok: true }), me: async () => ({}), signOut: async () => ({ ok: true }) });
  const started = await staticApp.listen({ port: 0 });
  site = { url: started.url, app: staticApp };
});

after(async () => {
  await site?.app.close();
  if (staticDir !== "") rmSync(path.dirname(staticDir), { recursive: true, force: true });
});

test("static files: content types and caching", async () => {
  const base = site?.url ?? "";
  const index = await fetch(`${base}/`);
  assert.equal(index.status, 200);
  assert.equal(index.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(index.headers.get("cache-control"), "no-cache");
  assert.equal(await index.text(), "<!doctype html><title>App</title>");

  const script = await fetch(`${base}/assets/main-5XKQ2M7A.js`);
  assert.equal(script.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(script.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(await script.text(), "console.log(1);");

  const style = await fetch(`${base}/style.css`);
  assert.equal(style.headers.get("content-type"), "text/css; charset=utf-8");
  assert.equal(style.headers.get("cache-control"), "no-cache");
  assert.equal((await fetch(`${base}/logo.svg`)).headers.get("content-type"), "image/svg+xml");

  const etag = style.headers.get("etag") ?? "";
  const again = await fetch(`${base}/style.css`, { headers: { "if-none-match": etag } });
  assert.equal(again.status, 304);

  const head = await fetch(`${base}/style.css`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "6");
});

test("static files: SPA fallback for paths without an extension, 404 otherwise", async () => {
  const base = site?.url ?? "";
  const page = await fetch(`${base}/board/42`);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "<!doctype html><title>App</title>");
  assert.equal((await fetch(`${base}/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/style.css`, { method: "POST" })).status, 405);
  // APIs still answer, and an unknown API route is not swallowed by the fallback.
  const api = await fetch(`${base}/api/session/me`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.deepEqual(await api.json(), {});
  assert.equal((await fetch(`${base}/api/nothing/here`, { method: "POST" })).status, 404);
});

test("static files: no path traversal", async () => {
  const base = site?.url ?? "";
  for (const pathname of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/..%2f..%2fsecret.txt", "/..%5csecret.txt"]) {
    const response = await rawGet(base, pathname);
    assert.equal(response.status, 403, pathname);
    assert.doesNotMatch(response.body, /top secret/);
  }
  assert.equal((await rawGet(base, "/%E0%A4%A")).status, 400);
  assert.equal((await rawGet(base, "/a%00.txt")).status, 400);
});

test("static: a missing folder is an error at creation", () => {
  assert.throws(() => createServer({ static: { dir: "does/not/exist" } }), /is not a folder\. Fix: build the client first/);
});

test("authorizeStream keeps anonymous visitors off the live events", async () => {
  const guarded = createServer({
    log: false,
    secret: SECRET,
    authorizeStream: (_request, { cookies }) => cookies.get("session") === "ana",
  });
  const started = await guarded.listen({ port: 0 });
  try {
    const anonymous = await fetch(`${started.url}/api/_events`);
    assert.equal(anonymous.status, 401);
    assert.match(await anonymous.text(), /Sign in first/);

    const controller = new AbortController();
    const signedIn = await fetch(`${started.url}/api/_events`, { headers: { cookie: "session=ana" }, signal: controller.signal });
    assert.equal(signedIn.status, 200);
    assert.equal(guarded.streamCount(), 1);
    controller.abort();
    await signedIn.body?.cancel().catch(() => {});
  } finally {
    await guarded.close();
  }
});

test("connect() uses the fetch it is given, for calls and live events", async () => {
  const seen: string[] = [];
  const tracingFetch: typeof fetch = (input, init) => {
    seen.push(String(input));
    return fetch(input, init);
  };
  const items = connect(itemsApi, { baseUrl: `${url}/api`, fetch: tracingFetch, clientId: "tab-fetch" });
  await items.create({ name: "Desk" });
  const stop = items.on("added", () => {});
  while (!seen.some((target) => target.includes("_events"))) await new Promise((resolve) => setTimeout(resolve, 5));
  stop();
  assert.ok(seen.some((target) => target.endsWith("/api/items/create")), seen.join(", "));
});
