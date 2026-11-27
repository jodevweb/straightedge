// The server: implements the APIs declared with defineApi(), and serves the built client in production.
// Node only (entry "straightedge/server").
//
//   const app = createServer({
//     context: async (request, { cookies }) => ({ user: await sessionUser(cookies.get("session")) }),
//     static: { dir: "dist-app/tracker", spa: true },        // production: serve the built client
//   });
//   app.implement(issuesApi, {
//     list:   async (input, ctx) => db.issues(input.projectId),            // input typed from the schema
//     create: async (input, ctx) => {
//       const issue = await db.insert(input, ctx.user);
//       ctx.publish(issuesApi, "changed", { issueId: issue.id, kind: "created" });
//       return issue;                                                       // checked against the output schema
//     },
//   });
//   const { url } = await app.listen({ port: 5190, host: "127.0.0.1" });   // port 0: any free port
//   await app.close();                                                      // ends live streams, then stops
//
// Each call goes through the same visible steps, and each failure has its status:
//   route (404) → POST (405) → JSON content type (415) → body ≤ 1 MB (413) → valid JSON (400)
//   → input schema (400 + field errors) → context → handler → output schema (500, logged) → 200.
// In a handler: throw new ApiError(404, "No issue with this id.") or reject(404, ...) answers with that status.
// Any other error is a 500 "Internal error." for the client, the full stack in the server log.
// One log line per call: "issues.create 200 4 ms".
//
// Why POST + JSON only: a cross-site <form> cannot send a JSON body without a CORS preflight, which this server
// never grants, and cookies default to SameSite=Lax. That is the CSRF protection; keep it in mind before
// adding other routes.

import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { ApiError, CLIENT_HEADER, EVENTS_PATH, describeErrors, isApi } from "./api.ts";
import type { AnyApi, AnyEndpoint, InputOf, OutputOf, WireEvent } from "./api.ts";
import type { Errors, Infer } from "./schema.ts";

export { ApiError, reject } from "./api.ts";

// --- Types -------------------------------------------------------------------------

/** The request, as handlers and context() see it. Header names are lower case. */
export interface ServerRequest {
  readonly method: string;
  /** Path and query, as sent: "/api/issues/list". */
  readonly url: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
}

export interface CookieOptions {
  /** Lifetime in seconds. Without it, the cookie ends with the browser session. */
  readonly maxAge?: number;
  /** Default true: page scripts cannot read it. */
  readonly httpOnly?: boolean;
  /** Default "Lax". "None" requires secure: true. */
  readonly sameSite?: "Strict" | "Lax" | "None";
  /** Default "/". */
  readonly path?: string;
  /** Only sent over https. Default false; set it in production behind https. */
  readonly secure?: boolean;
  /** Sign the value with createServer({ secret }): a changed value is read back as undefined. */
  readonly signed?: boolean;
}

export interface Cookies {
  /** The cookie's value, or undefined. With { signed: true }, undefined too if the signature does not match. */
  get(name: string, options?: { readonly signed?: boolean }): string | undefined;
  set(name: string, value: string, options?: CookieOptions): void;
  delete(name: string, options?: { readonly path?: string }): void;
}

export type Publish = <A extends AnyApi, K extends keyof A["events"] & string>(api: A, event: K, data: Infer<A["events"][K]>) => void;

/** What every handler receives besides its input: your context, plus these. */
export interface RequestTools {
  readonly request: ServerRequest;
  readonly cookies: Cookies;
  /** The calling tab's id (header x-straightedge-client), null for clients that send none. */
  readonly clientId: string | null;
  /** Publishes a live event; the calling tab receives it with fromThisTab: true. */
  readonly publish: Publish;
}

export type HandlerContext<Ctx> = Ctx & RequestTools;

export type Handlers<A extends AnyApi, Ctx> = {
  readonly [K in keyof A["endpoints"]]: (
    input: InputOf<A["endpoints"][K]>,
    ctx: HandlerContext<Ctx>,
  ) => OutputOf<A["endpoints"][K]> | Promise<OutputOf<A["endpoints"][K]>>;
};

export interface Logger {
  /** One line per call: "issues.create 200 4 ms". */
  info(line: string): void;
  /** Handler crashes and invalid outputs, with the endpoint name and the stack. */
  error(line: string): void;
}

export interface StaticOptions {
  /** The built client, relative to the current directory (or absolute). */
  readonly dir: string;
  /** Single-page app: unknown paths without an extension get index.html (the client router takes over). */
  readonly spa?: boolean;
}

export interface ServerOptions<Ctx extends object> {
  /** Builds what handlers receive as ctx (the signed-in user, a database handle...). Its return type types ctx. */
  readonly context?: (request: ServerRequest, tools: { readonly cookies: Cookies }) => Ctx | Promise<Ctx>;
  /** Where APIs are mounted. Default "/api" (the client's default too). */
  readonly baseUrl?: string;
  readonly static?: StaticOptions;
  /** Secret for signed cookies (at least 32 characters). Keep it out of the code: process.env.SESSION_SECRET. */
  readonly secret?: string;
  /** true (default): call lines and errors on the console. false: no call lines (errors still go to console.error). */
  readonly log?: boolean | Logger;
  /** Largest accepted request body. Default 1 MB. */
  readonly maxBodyBytes?: number;
  /** Interval of the keep-alive comment on live streams. Default 15 s. */
  readonly heartbeatMs?: number;
  /**
   * Who may open the live event stream. Every published event goes to every open stream, so an app with
   * private data must say no to anonymous visitors: authorizeStream: (request, { cookies }) => isSignedIn(cookies).
   * Refused → 401. Default: everyone (fine for public data only).
   */
  readonly authorizeStream?: (request: ServerRequest, tools: { readonly cookies: Cookies }) => boolean | Promise<boolean>;
}

export interface ListenOptions {
  /** 0 picks a free port; the real one is in the result. Default 0. */
  readonly port?: number;
  /** Default "127.0.0.1" (this machine only). "0.0.0.0" opens it to the network. */
  readonly host?: string;
}

export interface App<Ctx> {
  /** Attaches the handlers of an api: every endpoint exactly once. */
  implement<A extends AnyApi>(api: A, handlers: NoInfer<Handlers<A, Ctx>>): void;
  /** Publishes a live event outside a request (a timer, a job): every tab gets it with fromThisTab: false. */
  readonly publish: Publish;
  listen(options?: ListenOptions): Promise<{ readonly url: string; readonly port: number }>;
  /** Ends live streams, waits for running calls, then stops listening. */
  close(): Promise<void>;
  /** The raw Node handler, to mount the app inside another http server (a dev server). */
  readonly handle: (request: IncomingMessage, response: ServerResponse) => void;
  /** Number of open live-event streams (diagnostics, tests). */
  readonly streamCount: () => number;
}

// --- Constants ---------------------------------------------------------------------

const ONE_MB = 1024 * 1024;
const RESERVED_CONTEXT_KEYS = ["request", "cookies", "clientId", "publish"] as const;
const CLIENT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// esbuild's default content hash: 8+ characters of uppercase base32 ("main-5XKQ2M7A.js").
const HASHED_FILE = /[-.][A-Z0-9]{8,}\.[A-Za-z0-9]+$/;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

// --- createServer -------------------------------------------------------------------

export function createServer<Ctx extends object = Record<never, never>>(options: ServerOptions<Ctx> = {}): App<Ctx> {
  const baseUrl = normalizeBase(options.baseUrl ?? "/api");
  const maxBodyBytes = options.maxBodyBytes ?? ONE_MB;
  const heartbeatMs = options.heartbeatMs ?? 15_000;
  const logger: Logger =
    options.log === false
      ? { info: () => {}, error: (line) => console.error(line) }
      : options.log === undefined || options.log === true
        ? { info: (line) => console.log(line), error: (line) => console.error(line) }
        : options.log;
  if (options.secret !== undefined && options.secret.length < 32) {
    throw new Error(
      "[straightedge] createServer({ secret }): the secret is shorter than 32 characters, so signed cookies could be forged. " +
        "Fix: use a long random string, e.g. node -e \"console.log(crypto.randomBytes(32).toString('hex'))\", kept in an environment variable.",
    );
  }
  const staticRoot = options.static === undefined ? undefined : checkStatic(options.static);

  const implemented = new Map<string, { readonly api: AnyApi; readonly handlers: Record<string, Function> }>();
  const streams = new Set<ServerResponse>();
  const running = new Set<Promise<void>>();
  let closing = false;

  const heartbeat = setInterval(() => {
    for (const stream of streams) stream.write(": heartbeat\n\n");
  }, heartbeatMs);
  heartbeat.unref();

  function publishFrom(origin: string | null): Publish {
    return (api, event, data) => {
      if (!isApi(api)) {
        throw new Error("[straightedge] publish(api, event, data): the first argument is not an api. Fix: pass the value returned by defineApi().");
      }
      const eventSchema = Object.hasOwn(api.events, event) ? api.events[event] : undefined;
      if (eventSchema === undefined) {
        const known = Object.keys(api.events);
        throw new Error(
          `[straightedge] publish(${api.name}, "${event}"): the api "${api.name}" declares no such event. ` +
            `Fix: use one of ${known.length === 0 ? "(none declared)" : known.map((k) => `"${k}"`).join(", ")}, or declare it in defineApi({ events }).`,
        );
      }
      const parsed = eventSchema.parse(data);
      if (!parsed.ok) {
        throw new Error(
          `[straightedge] publish(${api.name}, "${event}"): the data does not match the event schema (${describeErrors(parsed.errors)}). ` +
            "Fix: publish exactly what the event schema declares.",
        );
      }
      const wire: WireEvent = { api: api.name, event, data: parsed.value, origin };
      const line = `data: ${JSON.stringify(wire)}\n\n`;
      for (const stream of streams) stream.write(line);
    };
  }
  const publish = publishFrom(null);

  function implement(api: AnyApi, handlers: Record<string, unknown>): void {
    if (!isApi(api)) {
      throw new Error("[straightedge] implement(api, handlers): the first argument is not an api. Fix: pass the value returned by defineApi().");
    }
    if (implemented.has(api.name)) {
      throw new Error(
        `[straightedge] implement(${api.name}): this api is already implemented on this server. ` +
          "Fix: call implement() once per api, with every handler in the same object.",
      );
    }
    const endpointNames = Object.keys(api.endpoints);
    const missing = endpointNames.filter((name) => typeof handlers[name] !== "function");
    if (missing.length > 0) {
      throw new Error(
        `[straightedge] implement(${api.name}): no handler for ${missing.map((name) => `${api.name}.${name}`).join(", ")}. ` +
          "Fix: add an async (input, ctx) => ... function for each endpoint of the api.",
      );
    }
    const extra = Object.keys(handlers).filter((name) => !Object.hasOwn(api.endpoints, name));
    if (extra.length > 0) {
      throw new Error(
        `[straightedge] implement(${api.name}): ${extra.map((name) => `"${name}"`).join(", ")} is not an endpoint of this api. ` +
          `Fix: declare it in defineApi({ endpoints }) or remove it (endpoints: ${endpointNames.join(", ")}).`,
      );
    }
    implemented.set(api.name, { api, handlers: handlers as Record<string, Function> });
  }

  function handle(request: IncomingMessage, response: ServerResponse): void {
    const task = route(request, response).catch((error: unknown) => {
      logger.error(`[straightedge] unexpected server error on ${request.method} ${request.url}:\n${stackOf(error)}`);
      if (!response.headersSent) sendJson(response, 500, { message: "Internal error.", errors: { "": "Internal error." } }, []);
      else response.destroy();
    });
    running.add(task);
    void task.finally(() => running.delete(task));
  }

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const rawUrl = request.url ?? "/";
    const pathname = rawUrl.split("?")[0] ?? "/";
    if (pathname === baseUrl || pathname.startsWith(`${baseUrl}/`)) {
      const rest = pathname.slice(baseUrl.length + 1);
      if (rest === EVENTS_PATH) return openStream(request, response);
      return callEndpoint(request, response, rest);
    }
    if (staticRoot !== undefined) return serveStatic(request, response, staticRoot, pathname, options.static?.spa === true);
    sendText(response, 404, `Not found: ${pathname}. APIs are under ${baseUrl}/<api>/<endpoint>.`);
  }

  async function callEndpoint(request: IncomingMessage, response: ServerResponse, rest: string): Promise<void> {
    const started = performance.now();
    const [apiName = "", endpointName = "", ...more] = rest.split("/");
    const entry = more.length === 0 ? implemented.get(apiName) : undefined;
    const spec: AnyEndpoint | undefined =
      entry !== undefined && Object.hasOwn(entry.api.endpoints, endpointName) ? entry.api.endpoints[endpointName] : undefined;
    const label = spec === undefined ? `${request.method} ${baseUrl}/${rest}` : `${apiName}.${endpointName}`;
    const cookieJar = createCookies(request.headers.cookie, options.secret);
    const finish = (status: number, body: unknown): void => {
      sendJson(response, status, body, cookieJar.outgoing);
      logger.info(`${label} ${status} ${Math.round(performance.now() - started)} ms`);
    };
    const fail = (status: number, message: string, errors?: Errors): void =>
      finish(status, { message, errors: errors ?? { "": message } });

    if (entry === undefined || spec === undefined) {
      await drain(request, maxBodyBytes);
      return fail(404, `No endpoint at ${baseUrl}/${rest}. Calls are POST ${baseUrl}/<api>/<endpoint> with a JSON body.`);
    }
    if (request.method !== "POST") {
      await drain(request, maxBodyBytes);
      response.setHeader("allow", "POST");
      return fail(405, `${label} only accepts POST (got ${request.method}). Use the client from connect(), or POST a JSON body.`);
    }
    const type = request.headers["content-type"] ?? "";
    if (!/^application\/json\s*(;|$)/i.test(type)) {
      await drain(request, maxBodyBytes);
      return fail(415, `${label} only accepts a JSON body (content-type: application/json, got ${type === "" ? "none" : type}).`);
    }
    const body = await readBody(request, maxBodyBytes);
    if (body === undefined) {
      response.setHeader("connection", "close");
      return fail(413, `The request body is larger than the limit (${maxBodyBytes} bytes).`);
    }
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      return fail(400, "The request body is not valid JSON.");
    }
    const input = spec.input.parse(json);
    if (!input.ok) return fail(400, `Invalid input: ${describeErrors(input.errors)}`, input.errors);

    const headerId = request.headers[CLIENT_HEADER];
    const clientId = typeof headerId === "string" && CLIENT_ID.test(headerId) ? headerId : null;
    const serverRequest = toServerRequest(request);
    let output: unknown;
    try {
      const userContext = options.context === undefined ? {} : await options.context(serverRequest, { cookies: cookieJar.cookies });
      checkContext(userContext);
      const tools: RequestTools = { request: serverRequest, cookies: cookieJar.cookies, clientId, publish: publishFrom(clientId) };
      const handler = entry.handlers[endpointName] as (input: unknown, ctx: unknown) => unknown;
      output = await handler(input.value, { ...userContext, ...tools });
    } catch (error) {
      if (error instanceof ApiError) return fail(error.status === 0 ? 500 : error.status, error.message, error.errors);
      logger.error(`[straightedge] ${label} threw:\n${stackOf(error)}`);
      return fail(500, "Internal error.");
    }
    const checked = spec.output.parse(output);
    if (!checked.ok) {
      logger.error(
        `[straightedge] the server returned invalid data for ${label}: ${describeErrors(checked.errors)} ` +
          "Fix: make the handler return what the output schema declares (or update the schema).",
      );
      return fail(500, "Internal error.");
    }
    finish(200, checked.value);
  }

  async function openStream(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method !== "GET") {
      response.setHeader("allow", "GET");
      return sendText(response, 405, `${baseUrl}/${EVENTS_PATH} is a live event stream: open it with GET.`);
    }
    if (closing) return sendText(response, 503, "The server is shutting down.");
    if (options.authorizeStream !== undefined) {
      const { cookies } = createCookies(request.headers.cookie, options.secret);
      if (!(await options.authorizeStream(toServerRequest(request), { cookies }))) {
        return sendText(response, 401, "Not allowed to receive live events. Sign in first.");
      }
    }
    if (closing) return sendText(response, 503, "The server is shutting down.");
    // The stream URL carries ?client=<id> for logs and proxies; fromThisTab is decided by the browser, which compares
    // each event's origin (the client id of the request that published it) with its own id.
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    response.write(": connected\n\n");
    streams.add(response);
    const cleanup = (): void => {
      streams.delete(response);
    };
    request.on("close", cleanup);
    response.on("close", cleanup);
  }

  function checkContext(value: unknown): asserts value is object {
    if (typeof value !== "object" || value === null) {
      throw new Error("[straightedge] createServer({ context }): context() must return an object. Fix: return { user, ... }.");
    }
    for (const key of RESERVED_CONTEXT_KEYS) {
      if (Object.hasOwn(value, key)) {
        throw new Error(
          `[straightedge] createServer({ context }): context() returned the key "${key}", which ctx already provides. Fix: rename it.`,
        );
      }
    }
  }

  const server = http.createServer(handle);
  let listening = false;

  return {
    implement: implement as App<Ctx>["implement"],
    publish,
    handle,
    streamCount: () => streams.size,
    listen(listenOptions = {}) {
      if (closing) {
        return Promise.reject(new Error("[straightedge] listen: this app was closed. Fix: create a new app with createServer() to start again."));
      }
      const host = listenOptions.host ?? "127.0.0.1";
      const port = listenOptions.port ?? 0;
      return new Promise((resolve, rejectListen) => {
        const onError = (error: NodeJS.ErrnoException): void => {
          rejectListen(
            error.code === "EADDRINUSE"
              ? new Error(`[straightedge] listen: port ${port} is already in use on ${host}. Fix: stop the other process or pick another port (0 = any free port).`)
              : error,
          );
        };
        server.once("error", onError);
        server.listen(port, host, () => {
          server.off("error", onError);
          listening = true;
          const address = server.address();
          const realPort = typeof address === "object" && address !== null ? address.port : port;
          const shownHost = host.includes(":") ? `[${host}]` : host;
          resolve({ url: `http://${shownHost}:${realPort}`, port: realPort });
        });
      });
    },
    async close() {
      closing = true;
      clearInterval(heartbeat);
      for (const stream of streams) stream.end();
      streams.clear();
      if (!listening) return;
      listening = false;
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.allSettled([...running]);
      server.closeIdleConnections();
      // Keep-alive sockets that are still busy get a short grace period, then are cut.
      const timer = setTimeout(() => server.closeAllConnections(), 2_000);
      await closed;
      clearTimeout(timer);
    },
  };
}

// --- Request helpers ------------------------------------------------------------------

function normalizeBase(base: string): string {
  const trimmed = base.replace(/\/+$/, "");
  if (!trimmed.startsWith("/") || trimmed.length < 2) {
    throw new Error(`[straightedge] createServer({ baseUrl: "${base}" }): baseUrl must be a path like "/api". Fix: start it with "/".`);
  }
  return trimmed;
}

function toServerRequest(request: IncomingMessage): ServerRequest {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(request.headers)) headers[name] = Array.isArray(value) ? value.join(", ") : value;
  return { method: request.method ?? "GET", url: request.url ?? "/", headers };
}

/** The body as text, or undefined if it is larger than the limit. */
async function readBody(request: IncomingMessage, limit: number): Promise<string | undefined> {
  const declared = Number(request.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    await drain(request, limit);
    return undefined;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) tooLarge = true;
    else chunks.push(chunk);
    if (size > limit * 8) {
      request.destroy();
      break;
    }
  }
  return tooLarge ? undefined : Buffer.concat(chunks).toString("utf8");
}

/**
 * Reads and discards the body, so the client gets the answer instead of a reset connection.
 * A body far above the limit is cut off.
 */
async function drain(request: IncomingMessage, limit: number): Promise<void> {
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit * 8) {
      request.destroy();
      return;
    }
  }
}

function sendJson(response: ServerResponse, status: number, body: unknown, cookies: readonly string[]): void {
  const text = JSON.stringify(body);
  if (cookies.length > 0) response.setHeader("set-cookie", [...cookies]);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
  });
  response.end(text);
}

function sendText(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "content-length": Buffer.byteLength(text) });
  response.end(text);
}

function stackOf(error: unknown): string {
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

// --- Cookies --------------------------------------------------------------------------

function createCookies(header: string | undefined, secret: string | undefined): { cookies: Cookies; outgoing: string[] } {
  const values = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const raw = part.slice(index + 1).trim();
    try {
      values.set(name, decodeURIComponent(raw));
    } catch {
      values.set(name, raw);
    }
  }
  const outgoing: string[] = [];

  const needSecret = (what: string): string => {
    if (secret === undefined) {
      throw new Error(
        `[straightedge] cookies.${what}: signed cookies need a secret. Fix: createServer({ secret: process.env.SESSION_SECRET, ... }).`,
      );
    }
    return secret;
  };
  const checkName = (name: string, what: string): void => {
    if (!COOKIE_NAME.test(name)) {
      throw new Error(`[straightedge] cookies.${what}("${name}"): not a valid cookie name. Fix: use letters, digits, "-" and "_".`);
    }
  };

  const cookies: Cookies = {
    get(name, getOptions = {}) {
      const value = values.get(name);
      if (value === undefined || getOptions.signed !== true) return value;
      const key = needSecret("get");
      const dot = value.lastIndexOf(".");
      if (dot === -1) return undefined;
      const content = value.slice(0, dot);
      const given = Buffer.from(value.slice(dot + 1));
      const expected = Buffer.from(sign(key, name, content));
      return given.length === expected.length && timingSafeEqual(given, expected) ? content : undefined;
    },
    set(name, value, setOptions = {}) {
      checkName(name, "set");
      if (setOptions.sameSite === "None" && setOptions.secure !== true) {
        throw new Error(`[straightedge] cookies.set("${name}"): sameSite "None" requires secure: true (browsers drop it otherwise). Fix: add secure: true.`);
      }
      const stored = setOptions.signed === true ? `${value}.${sign(needSecret("set"), name, value)}` : value;
      values.set(name, stored);
      const parts = [`${name}=${encodeURIComponent(stored)}`, `Path=${setOptions.path ?? "/"}`];
      if (setOptions.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(setOptions.maxAge)}`);
      if (setOptions.httpOnly !== false) parts.push("HttpOnly");
      parts.push(`SameSite=${setOptions.sameSite ?? "Lax"}`);
      if (setOptions.secure === true) parts.push("Secure");
      outgoing.push(parts.join("; "));
    },
    delete(name, deleteOptions = {}) {
      checkName(name, "delete");
      values.delete(name);
      outgoing.push(`${name}=; Path=${deleteOptions.path ?? "/"}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`);
    },
  };
  return { cookies, outgoing };
}

function sign(secret: string, name: string, value: string): string {
  // The name is signed too: a valid "role" cookie cannot be replayed as "session".
  return createHmac("sha256", secret).update(`${name}=${value}`).digest("base64url");
}

// --- Static files ---------------------------------------------------------------------

function checkStatic(options: StaticOptions): string {
  const root = path.resolve(options.dir);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(
      `[straightedge] createServer({ static: { dir: "${options.dir}" } }): ${root} is not a folder. Fix: build the client first, or correct dir.`,
    );
  }
  if (options.spa === true && !existsSync(path.join(root, "index.html"))) {
    throw new Error(
      `[straightedge] createServer({ static: { spa: true } }): ${path.join(root, "index.html")} does not exist. Fix: build the client first, or correct dir.`,
    );
  }
  return root;
}

async function serveStatic(request: IncomingMessage, response: ServerResponse, root: string, pathname: string, spa: boolean): Promise<void> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("allow", "GET, HEAD");
    return sendText(response, 405, "Static files only accept GET and HEAD.");
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendText(response, 400, "Malformed URL.");
  }
  if (decoded.includes("\0")) return sendText(response, 400, "Malformed URL.");
  const file = path.resolve(root, `.${decoded.replace(/\\/g, "/")}`);
  if (file !== root && !file.startsWith(root + path.sep)) return sendText(response, 403, "Forbidden.");

  let target = file;
  let info = await stat(target).catch(() => undefined);
  if (info?.isDirectory() === true) {
    target = path.join(target, "index.html");
    info = await stat(target).catch(() => undefined);
  }
  if (info === undefined || !info.isFile()) {
    const lastSegment = decoded.split("/").pop() ?? "";
    if (!spa || lastSegment.includes(".")) return sendText(response, 404, `Not found: ${pathname}`);
    target = path.join(root, "index.html");
    info = await stat(target).catch(() => undefined);
    if (info === undefined) return sendText(response, 404, `Not found: ${pathname}`);
  }

  const extension = path.extname(target).toLowerCase();
  const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  const cache = extension !== ".html" && HASHED_FILE.test(path.basename(target)) ? "public, max-age=31536000, immutable" : "no-cache";
  const headers = {
    "content-type": CONTENT_TYPES[extension] ?? "application/octet-stream",
    "cache-control": cache,
    etag,
    "x-content-type-options": "nosniff",
  };
  if (request.headers["if-none-match"] === etag) {
    response.writeHead(304, headers);
    return void response.end();
  }
  response.writeHead(200, { ...headers, "content-length": info.size });
  if (request.method === "HEAD") return void response.end();
  await new Promise<void>((resolve) => {
    const stream = createReadStream(target);
    stream.on("error", () => {
      response.destroy();
      resolve();
    });
    stream.on("end", resolve);
    stream.pipe(response);
  });
}
