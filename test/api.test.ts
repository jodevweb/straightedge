// The client side of src/api.ts, against a real server (src/server.ts) on a free port.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { schema } from "../src/schema.ts";
import { defineApi, endpoint, connect, ApiError, errorsOf, reject } from "../src/api.ts";
import { createServer } from "../src/server.ts";

const issue = schema.object({
  id: schema.string(),
  title: schema.string({ min: 3 }),
  points: schema.optional(schema.number()),
});

const issuesApi = defineApi({
  name: "issues",
  endpoints: {
    list: endpoint({ input: schema.object({ projectId: schema.string() }), output: schema.array(issue) }),
    create: endpoint({ input: schema.object({ title: schema.string({ min: 3 }) }), output: issue }),
    get: endpoint({ input: schema.object({ id: schema.string() }), output: issue }),
    slow: endpoint({ input: schema.object({}), output: schema.object({ done: schema.boolean() }) }),
  },
  events: { changed: schema.object({ issueId: schema.string(), kind: schema.enum(["created", "updated", "deleted"]) }) },
});

const pingApi = defineApi({
  name: "ping",
  endpoints: { ping: endpoint({ input: schema.object({}), output: schema.object({ pong: schema.boolean() }) }) },
  events: { tick: schema.object({ n: schema.number() }) },
});

const database = [{ id: "1", title: "First issue" }];
let calls = 0;

function makeApp() {
  const app = createServer({ log: false });
  app.implement(issuesApi, {
    list: async () => {
      calls += 1;
      return database;
    },
    create: async (input, ctx) => {
      calls += 1;
      const saved = { id: String(database.length + 1), title: input.title };
      database.push(saved);
      ctx.publish(issuesApi, "changed", { issueId: saved.id, kind: "created" });
      return saved;
    },
    get: async (input) => database.find((item) => item.id === input.id) ?? reject(404, "No issue with this id."),
    slow: () => new Promise((resolve) => setTimeout(() => resolve({ done: true }), 2_000)),
  });
  app.implement(pingApi, { ping: async () => ({ pong: true }) });
  return app;
}

const app = makeApp();
const { url } = await app.listen({ port: 0 });
const baseUrl = `${url}/api`;
const issues = connect(issuesApi, { baseUrl, clientId: "tab-a" });
after(() => app.close());

async function waitFor(check: () => boolean, what: string, timeoutMs = 3_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function captureConsoleError(): { lines: string[]; restore: () => void } {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
  return { lines, restore: () => void (console.error = original) };
}

// --- Definitions ------------------------------------------------------------------

test("defineApi checks names at definition", () => {
  const ok = endpoint({ input: schema.object({}), output: schema.object({}) });
  assert.throws(() => defineApi({ name: "bad-name", endpoints: { a: ok } }), /"bad-name" is not an identifier/);
  assert.throws(() => defineApi({ name: "issues", endpoints: { a: ok } }), /an api named "issues" is already defined.*Fix:/);
  assert.throws(() => defineApi({ name: "badEndpoint", endpoints: { "list-all": ok } }), /endpoint name "list-all" is not an identifier/);
  assert.throws(() => defineApi({ name: "reserved", endpoints: { on: ok } }), /"on" is reserved.*Fix: rename/);
  assert.throws(() => defineApi({ name: "badEvent", endpoints: { a: ok }, events: { "on-change": schema.object({}) } }), /event name "on-change"/);
  assert.throws(() => defineApi({ name: "empty", endpoints: {} }), /no endpoints/);
  assert.throws(() => defineApi({ name: "notEndpoint", endpoints: { a: {} as never } }), /"a" is not an endpoint.*endpoint\(\{ input, output \}\)/);
  // A failed definition does not reserve the name.
  assert.doesNotThrow(() => defineApi({ name: "empty", endpoints: { a: ok } }));
});

test("connect() refuses something that is not an api", () => {
  assert.throws(() => connect({} as never), /not an api.*defineApi/);
});

// --- Calls ------------------------------------------------------------------------

test("a call is a typed round trip", async () => {
  const created = await issues.create({ title: "Second issue" });
  assert.deepEqual(created, { id: "2", title: "Second issue" });
  const list = await issues.list({ projectId: "p1" });
  assert.deepEqual(list.map((item) => item.title), ["First issue", "Second issue"]);
});

test("the wire format is POST /api/<api>/<endpoint> with JSON and the client id header", async () => {
  let seen: { method?: string; url?: string; type?: string; client?: string; body: string } = { body: "" };
  const raw = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      seen = {
        ...(request.method === undefined ? {} : { method: request.method }),
        ...(request.url === undefined ? {} : { url: request.url }),
        type: String(request.headers["content-type"]),
        client: String(request.headers["x-straightedge-client"]),
        body,
      };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ pong: true }));
    });
  });
  await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
  const address = raw.address() as { port: number };
  const ping = connect(pingApi, { baseUrl: `http://127.0.0.1:${address.port}/root/`, clientId: "tab-x" });
  assert.deepEqual(await ping.ping({}), { pong: true });
  assert.deepEqual(seen, { method: "POST", url: "/root/ping/ping", type: "application/json", client: "tab-x", body: "{}" });
  await new Promise((resolve) => raw.close(resolve));
});

test("the client validates the input and sends nothing if it is invalid", async () => {
  const before = calls;
  const error = await issues.create({ title: "ab" }).then(
    () => assert.fail("should reject"),
    (e: unknown) => e,
  );
  assert.ok(error instanceof ApiError);
  assert.equal(error.status, 400);
  assert.equal(error.endpoint, "issues.create");
  assert.deepEqual(error.errors, { title: "At least 3 characters." });
  assert.match(error.message, /^\[straightedge\] issues\.create: the input does not match its schema \(title: At least 3 characters\.\), so no request was sent\. Fix:/);
  assert.equal(calls, before);
  assert.deepEqual(errorsOf(error), { title: "At least 3 characters." });
});

test("the server validates the input too (the client is never trusted)", async () => {
  const response = await fetch(`${baseUrl}/issues/create`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: 3 }),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { message: "Invalid input: title: Required.", errors: { title: "Required." } });
});

test("a status thrown by a handler reaches the caller as an ApiError", async () => {
  const error = await issues.get({ id: "nope" }).catch((e: unknown) => e);
  assert.ok(error instanceof ApiError);
  assert.equal(error.status, 404);
  assert.equal(error.endpoint, "issues.get");
  assert.equal(error.message, "issues.get failed (404): No issue with this id.");
  assert.deepEqual(errorsOf(error), { "": "No issue with this id." });
});

test("invalid data from the server is an error naming the endpoint and the path", async () => {
  const raw = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify([{ id: "1", title: 42 }]));
  });
  await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
  const address = raw.address() as { port: number };
  const broken = connect(issuesApi, { baseUrl: `http://127.0.0.1:${address.port}/api` });
  const error = await broken.list({ projectId: "p" }).catch((e: unknown) => e);
  assert.ok(error instanceof ApiError);
  assert.equal(error.status, 500);
  assert.match(error.message, /the server returned invalid data for issues\.list: 0\.title: Required\./);
  assert.deepEqual(errorsOf(error), { "": "The server returned invalid data." });
  await new Promise((resolve) => raw.close(resolve));
});

test("an answer that is not JSON says so, with the likely cause", async () => {
  const raw = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html>");
  });
  await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
  const address = raw.address() as { port: number };
  const wrong = connect(pingApi, { baseUrl: `http://127.0.0.1:${address.port}/api` });
  await assert.rejects(wrong.ping({}), /answered 200 with something that is not JSON \(text\/html\).*is baseUrl right/);
  await new Promise((resolve) => raw.close(resolve));
});

test("an unreachable server is status 0 with a message saying so", async () => {
  const raw = http.createServer();
  await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
  const freePort = (raw.address() as { port: number }).port;
  await new Promise((resolve) => raw.close(resolve));
  const nowhere = connect(pingApi, { baseUrl: `http://127.0.0.1:${freePort}/api` });
  const error = await nowhere.ping({}).catch((e: unknown) => e);
  assert.ok(error instanceof ApiError);
  assert.equal(error.status, 0);
  assert.match(error.message, /could not be reached at http:\/\/127\.0\.0\.1:\d+\/api\/ping\/ping.*Fix: check that the server is running/);
  assert.deepEqual(errorsOf(error), { "": "The server could not be reached." });
});

test("aborting rejects with the abort reason", async () => {
  const controller = new AbortController();
  const reason = new Error("superseded");
  const pending = issues.slow({}, { signal: controller.signal });
  setTimeout(() => controller.abort(reason), 50);
  await assert.rejects(pending, (error) => error === reason);
  // Already aborted: nothing is sent.
  await assert.rejects(issues.slow({}, { signal: AbortSignal.abort(reason) }), (error) => error === reason);
});

test("errorsOf works on any error", () => {
  assert.deepEqual(errorsOf(new Error("boom")), { "": "boom" });
  assert.deepEqual(errorsOf("text"), { "": "text" });
  assert.deepEqual(errorsOf(new ApiError(409, "Taken.", { errors: { email: "Already used." } })), { email: "Already used." });
  assert.throws(() => new ApiError(200, "fine"), /must be an error status/);
});

// --- Live events --------------------------------------------------------------------

test("an event reaches every tab; fromThisTab is true only for the tab that caused it", async () => {
  const tabB = connect(issuesApi, { baseUrl, clientId: "tab-b" });
  const seenA: { issueId: string; fromThisTab: boolean }[] = [];
  const seenB: { issueId: string; fromThisTab: boolean }[] = [];
  const stopA = issues.on("changed", (event, { fromThisTab }) => seenA.push({ issueId: event.issueId, fromThisTab }));
  const stopB = tabB.on("changed", (event, { fromThisTab }) => seenB.push({ issueId: event.issueId, fromThisTab }));
  await waitFor(() => app.streamCount() === 2, "two streams");

  const created = await issues.create({ title: "Live issue" });
  await waitFor(() => seenA.length === 1 && seenB.length === 1, "the event on both tabs");
  assert.deepEqual(seenA, [{ issueId: created.id, fromThisTab: true }]);
  assert.deepEqual(seenB, [{ issueId: created.id, fromThisTab: false }]);

  // Published outside a request: nobody's.
  app.publish(issuesApi, "changed", { issueId: "9", kind: "deleted" });
  await waitFor(() => seenA.length === 2 && seenB.length === 2, "the server event");
  assert.equal(seenA[1]?.fromThisTab, false);
  assert.equal(seenB[1]?.fromThisTab, false);

  stopA();
  stopB();
  await waitFor(() => app.streamCount() === 0, "streams closed");
});

test("one stream per baseUrl is shared by every api, and closes with its last listener", async () => {
  const ping = connect(pingApi, { baseUrl, clientId: "tab-a" });
  const ticks: number[] = [];
  const changes: string[] = [];
  const stopTick = ping.on("tick", (event) => ticks.push(event.n));
  const stopChanged = issues.on("changed", (event) => changes.push(event.kind));
  const stopChangedAgain = issues.on("changed", () => {});
  await waitFor(() => app.streamCount() === 1, "the stream");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(app.streamCount(), 1);

  app.publish(pingApi, "tick", { n: 1 });
  app.publish(issuesApi, "changed", { issueId: "1", kind: "updated" });
  await waitFor(() => ticks.length === 1 && changes.length === 1, "both events");

  stopTick();
  stopChanged();
  stopChanged(); // stopping twice is harmless
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(app.streamCount(), 1, "one listener is left");
  stopChangedAgain();
  await waitFor(() => app.streamCount() === 0, "the stream to close");
});

test("on() with an unknown event fails with the known ones", () => {
  assert.throws(() => (issues.on as (event: string, handler: () => void) => () => void)("renamed", () => {}), /declares no such event.*"changed"/);
});

test("an event that does not match its schema is logged and the handler is not called", async () => {
  const raw = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(": hello\n\n");
    response.write(`data: ${JSON.stringify({ api: "issues", event: "changed", data: { issueId: 1, kind: "eaten" }, origin: null })}\n\n`);
    response.write(`data: ${JSON.stringify({ api: "issues", event: "changed", data: { issueId: "2", kind: "created" }, origin: "tab-z" })}\r\n\r\n`);
  });
  await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
  const address = raw.address() as { port: number };
  const console = captureConsoleError();
  try {
    const tab = connect(issuesApi, { baseUrl: `http://127.0.0.1:${address.port}/api`, clientId: "tab-z" });
    const received: { id: string; mine: boolean }[] = [];
    const stop = tab.on("changed", (event, { fromThisTab }) => received.push({ id: event.issueId, mine: fromThisTab }));
    await waitFor(() => received.length === 1, "the valid event");
    stop();
    assert.deepEqual(received, [{ id: "2", mine: true }]);
    assert.equal(console.lines.length, 1);
    assert.match(console.lines[0] ?? "", /live event issues\.changed does not match its schema \(issueId: Required\., kind: One of: created, updated, deleted\.\); the handler was not called/);
  } finally {
    console.restore();
    raw.closeAllConnections();
    await new Promise((resolve) => raw.close(resolve));
  }
});

test("the stream reconnects after the server restarts", async () => {
  const restartable = createServer({ log: false });
  restartable.implement(pingApi, { ping: async () => ({ pong: true }) });
  const first = await restartable.listen({ port: 0 });
  const tab = connect(pingApi, { baseUrl: `${first.url}/api`, clientId: "tab-r" });
  const ticks: number[] = [];
  const stop = tab.on("tick", (event) => ticks.push(event.n));
  await waitFor(() => restartable.streamCount() === 1, "the first stream");
  restartable.publish(pingApi, "tick", { n: 1 });
  await waitFor(() => ticks.length === 1, "the first tick");

  await restartable.close();
  const second = createServer({ log: false });
  second.implement(pingApi, { ping: async () => ({ pong: true }) });
  await second.listen({ port: first.port });
  try {
    await waitFor(() => second.streamCount() === 1, "the reconnection", 5_000);
    second.publish(pingApi, "tick", { n: 2 });
    await waitFor(() => ticks.length === 2, "the tick after the restart");
    assert.deepEqual(ticks, [1, 2]);
  } finally {
    stop();
    await second.close();
  }
});

