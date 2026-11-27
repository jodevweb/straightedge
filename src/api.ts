// APIs: declared once, shared by the browser and the server, typed and validated on both sides.
//
//   export const issuesApi = defineApi({
//     name: "issues",
//     endpoints: {
//       list:   endpoint({ input: schema.object({ projectId: schema.string() }), output: schema.array(issueSchema) }),
//       create: endpoint({ input: issueInput, output: issueSchema }),
//     },
//     events: { changed: schema.object({ issueId: schema.string(), kind: schema.enum(["created", "updated", "deleted"]) }) },
//   });
//
// Browser:
//   const issues = connect(issuesApi, { baseUrl: "/api" });
//   const list = await issues.list({ projectId }, { signal });     // typed from the schemas, throws ApiError
//   const stop = issues.on("changed", (event, { fromThisTab }) => { ... });   // live events; stop() unsubscribes
//
// Server (src/server.ts): app.implement(issuesApi, { list: async (input, ctx) => ..., create: ... }).
//
// Wire format, nothing hidden:
//   - a call is POST `${baseUrl}/${api.name}/${endpoint}` with the input as a JSON body; the answer is the output
//     as JSON (status 200), or { message, errors } with a 4xx/5xx status;
//   - every request carries this tab's random client id in the `x-straightedge-client` header;
//   - live events come from GET `${baseUrl}/_events?client=<id>` (Server-Sent Events), one stream per baseUrl
//     shared by every connected API, opened on the first on() and closed when the last listener stops.
//
// Both sides validate: the client checks the input before sending (no request if it is invalid) and checks the
// output it receives (a server bug becomes an error naming the endpoint and the path); the server never trusts
// the client. No DOM, no Node API: this file runs on both sides.

import type { Errors, Infer, Schema } from "./schema.ts";

// --- Definitions -----------------------------------------------------------------

/** One endpoint: what it takes and what it returns. */
export interface Endpoint<I, O> {
  readonly input: Schema<I>;
  readonly output: Schema<O>;
}

export type AnyEndpoint = Endpoint<unknown, unknown>;

/** The type of an endpoint's input / output. */
export type InputOf<E> = E extends Endpoint<infer I, unknown> ? I : never;
export type OutputOf<E> = E extends Endpoint<unknown, infer O> ? O : never;

const API: unique symbol = Symbol("straightedge.api");

export interface Api<N extends string, E extends Record<string, AnyEndpoint>, V extends Record<string, Schema<unknown>>> {
  readonly name: N;
  readonly endpoints: E;
  readonly events: V;
  /** Brand: only defineApi() makes an Api. */
  readonly [API]: true;
}

export type AnyApi = Api<string, Record<string, AnyEndpoint>, Record<string, Schema<unknown>>>;

/** The payload type of an api's event: EventOf<typeof issuesApi, "changed">. */
export type EventOf<A extends AnyApi, K extends keyof A["events"]> = Infer<A["events"][K]>;

export interface ApiDefinition<N extends string, E extends Record<string, AnyEndpoint>, V extends Record<string, Schema<unknown>>> {
  /** An identifier: it is the URL segment (`/api/issues/...`) and must be unique in the process. */
  readonly name: N;
  readonly endpoints: E;
  /** Live events the server can publish, with the schema of their payload. */
  readonly events?: V;
}

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]*$/;
// `on` is the client's method for live events: an endpoint with that name would be hidden by it.
const RESERVED_ENDPOINTS = new Set(["on"]);
const definedNames = new Set<string>();

export function endpoint<I, O>(spec: { readonly input: Schema<I>; readonly output: Schema<O> }): Endpoint<I, O> {
  if (!isSchema(spec.input) || !isSchema(spec.output)) {
    throw new Error(
      "[straightedge] endpoint({ input, output }): input and output must both be schemas. " +
        "Fix: build them with schema.object(...), schema.array(...), etc. from \"straightedge\".",
    );
  }
  return { input: spec.input, output: spec.output };
}

export function defineApi<
  const N extends string,
  const E extends Record<string, AnyEndpoint>,
  const V extends Record<string, Schema<unknown>> = {},
>(definition: ApiDefinition<N, E, V>): Api<N, E, V> {
  const { name } = definition;
  if (typeof name !== "string" || !IDENTIFIER.test(name)) {
    throw new Error(
      `[straightedge] defineApi: the name ${JSON.stringify(name)} is not an identifier. ` +
        'Fix: use letters, digits and "_", starting with a letter (it becomes the URL segment /api/<name>/...).',
    );
  }
  if (definedNames.has(name)) {
    throw new Error(
      `[straightedge] defineApi: an api named "${name}" is already defined in this process. ` +
        "Fix: give every api a unique name, and define each one once in a shared module imported by the browser and the server.",
    );
  }
  const endpoints = definition.endpoints as Record<string, unknown>;
  if (typeof endpoints !== "object" || endpoints === null || Object.keys(endpoints).length === 0) {
    throw new Error(`[straightedge] defineApi("${name}"): no endpoints. Fix: declare at least one in endpoints: { ... }.`);
  }
  for (const [key, value] of Object.entries(endpoints)) {
    if (!IDENTIFIER.test(key)) {
      throw new Error(
        `[straightedge] defineApi("${name}"): the endpoint name "${key}" is not an identifier. ` +
          'Fix: use letters, digits and "_", starting with a letter.',
      );
    }
    if (RESERVED_ENDPOINTS.has(key)) {
      throw new Error(
        `[straightedge] defineApi("${name}"): "${key}" is reserved (the client uses ${name}.${key}() for live events). ` +
          "Fix: rename the endpoint.",
      );
    }
    const candidate = value as Partial<AnyEndpoint> | null;
    if (candidate === null || typeof candidate !== "object" || !isSchema(candidate.input) || !isSchema(candidate.output)) {
      throw new Error(
        `[straightedge] defineApi("${name}"): "${key}" is not an endpoint. Fix: write ${key}: endpoint({ input, output }).`,
      );
    }
  }
  const events = (definition.events ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(events)) {
    if (!IDENTIFIER.test(key)) {
      throw new Error(
        `[straightedge] defineApi("${name}"): the event name "${key}" is not an identifier. ` +
          'Fix: use letters, digits and "_", starting with a letter.',
      );
    }
    if (!isSchema(value)) {
      throw new Error(
        `[straightedge] defineApi("${name}"): the event "${key}" has no schema. Fix: write ${key}: schema.object({ ... }).`,
      );
    }
  }
  definedNames.add(name);
  return { name, endpoints: definition.endpoints, events: (definition.events ?? {}) as V, [API]: true };
}

/** True for an object made by defineApi(). */
export function isApi(value: unknown): value is AnyApi {
  return typeof value === "object" && value !== null && (value as { [API]?: unknown })[API] === true;
}

function isSchema(value: unknown): value is Schema<unknown> {
  return typeof value === "object" && value !== null && typeof (value as { parse?: unknown }).parse === "function";
}

// --- Errors ------------------------------------------------------------------------

/**
 * A failed call. `status` is the HTTP status (0 = the server could not be reached), `endpoint` is "api.endpoint",
 * `errors` are the field errors (forms show them; "" is the whole value). On the server, throw one from a handler
 * to answer with that status: throw new ApiError(404, "No issue with this id.").
 */
export class ApiError extends Error {
  readonly status: number;
  readonly endpoint: string;
  readonly errors: Errors;

  constructor(status: number, message: string, options: { readonly errors?: Errors; readonly endpoint?: string; readonly cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    if (!Number.isInteger(status) || (status !== 0 && (status < 400 || status > 599))) {
      throw new TypeError(
        `[straightedge] new ApiError(${String(status)}, ...): the status must be an error status (400 to 599, or 0 for "unreachable"). ` +
          "Fix: return the value normally for a success, or pick a 4xx (the caller's fault) or 5xx (the server's fault) status.",
      );
    }
    this.name = "ApiError";
    this.status = status;
    this.endpoint = options.endpoint ?? "";
    this.errors = options.errors !== undefined && Object.keys(options.errors).length > 0 ? options.errors : { "": message };
  }
}

/** In a handler: stop and answer with this status. reject(404, "No issue with this id."). */
export function reject(status: number, message: string, errors?: Errors): never {
  throw new ApiError(status, message, errors === undefined ? {} : { errors });
}

/** The field errors of any error: an ApiError's errors, otherwise { "": message }. Forms use it for server errors. */
export function errorsOf(error: unknown): Errors {
  if (error instanceof ApiError) return error.errors;
  if (error instanceof Error) return { "": error.message };
  return { "": String(error) };
}

// --- Client ------------------------------------------------------------------------

export interface ConnectOptions {
  /** Where the server mounts its APIs. Default "/api". Absolute ("http://127.0.0.1:5190/api") outside a browser. */
  readonly baseUrl?: string;
  /**
   * This tab's id, sent with every request so events it causes come back with fromThisTab: true.
   * Default: one random id per page load. Pass one only to simulate several tabs (tests).
   */
  readonly clientId?: string;
  /**
   * The fetch to use. Default: the global fetch (a browser sends its cookies by itself).
   * Pass one in tests to give each simulated tab its own cookies.
   */
  readonly fetch?: typeof fetch;
}

export interface CallOptions {
  /** Aborting rejects the call with the signal's reason (a task's signal, for "restart" concurrency). */
  readonly signal?: AbortSignal;
}

export interface EventMeta {
  /** True when the event was published while handling a request sent by this tab (same client id). */
  readonly fromThisTab: boolean;
}

export type Client<A extends AnyApi> = {
  readonly [K in keyof A["endpoints"]]: (input: InputOf<A["endpoints"][K]>, options?: CallOptions) => Promise<OutputOf<A["endpoints"][K]>>;
} & {
  /** Listens to a live event. Returns the function that stops listening. */
  on<K extends keyof A["events"] & string>(event: K, handler: (data: Infer<A["events"][K]>, meta: EventMeta) => void): () => void;
};

export const CLIENT_HEADER = "x-straightedge-client";
export const EVENTS_PATH = "_events";

let tabClientId: string | undefined;

/** This page's client id (random, created on first use). */
export function defaultClientId(): string {
  tabClientId ??= randomId();
  return tabClientId;
}

function randomId(): string {
  // getRandomValues works on plain http pages too (randomUUID needs a secure context).
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function connect<A extends AnyApi>(api: A, options: ConnectOptions = {}): Client<A> {
  if (!isApi(api)) {
    throw new Error("[straightedge] connect(api): the first argument is not an api. Fix: pass the value returned by defineApi({ ... }).");
  }
  const baseUrl = (options.baseUrl ?? "/api").replace(/\/+$/, "");
  const clientId = options.clientId ?? defaultClientId();
  // Looked up at each call, not now: a test may install its fetch after connect().
  const fetchImpl: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const client: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(api.endpoints)) {
    client[key] = (input: unknown, callOptions: CallOptions = {}) => call(api.name, key, spec, baseUrl, clientId, fetchImpl, input, callOptions);
  }
  client["on"] = (event: string, handler: (data: unknown, meta: EventMeta) => void) => {
    const eventSchema = Object.hasOwn(api.events, event) ? api.events[event] : undefined;
    if (eventSchema === undefined) {
      const known = Object.keys(api.events);
      throw new Error(
        `[straightedge] ${api.name}.on("${event}"): the api "${api.name}" declares no such event. ` +
          `Fix: use one of ${known.length === 0 ? "(none declared)" : known.map((k) => `"${k}"`).join(", ")}, or declare it in defineApi({ events }).`,
      );
    }
    if (typeof handler !== "function") {
      throw new Error(`[straightedge] ${api.name}.on("${event}", handler): the handler must be a function.`);
    }
    return streamFor(baseUrl, clientId, fetchImpl).listen(`${api.name}.${event}`, eventSchema, handler);
  };
  return client as Client<A>;
}

async function call(
  apiName: string,
  name: string,
  spec: AnyEndpoint,
  baseUrl: string,
  clientId: string,
  fetchImpl: typeof fetch,
  input: unknown,
  options: CallOptions,
): Promise<unknown> {
  const label = `${apiName}.${name}`;
  const { signal } = options;
  signal?.throwIfAborted();

  const parsedInput = spec.input.parse(input);
  if (!parsedInput.ok) {
    throw new ApiError(
      400,
      `[straightedge] ${label}: the input does not match its schema (${describeErrors(parsedInput.errors)}), so no request was sent. ` +
        "Fix: validate the values before calling (a form does it), or correct the call.",
      { errors: parsedInput.errors, endpoint: label },
    );
  }

  const url = `${baseUrl}/${apiName}/${name}`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", [CLIENT_HEADER]: clientId },
      body: JSON.stringify(parsedInput.value),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    if (signal?.aborted === true) throw signal.reason;
    throw unreachable(label, url, error);
  }

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (signal?.aborted === true) throw signal.reason;
    throw unreachable(label, url, error);
  }
  if (signal?.aborted === true) throw signal.reason;

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    const type = response.headers.get("content-type") ?? "no content type";
    throw new ApiError(
      response.ok ? 500 : response.status,
      `[straightedge] ${label}: the server answered ${response.status} with something that is not JSON (${type}). ` +
        `Fix: check that ${url} reaches a Straightedge server (is baseUrl right? does the dev server forward ${baseUrl}?).`,
      { endpoint: label, errors: { "": "The server sent an unexpected answer." } },
    );
  }

  if (!response.ok) {
    const failure = body as { message?: unknown; errors?: unknown } | null;
    const message = typeof failure?.message === "string" ? failure.message : `HTTP ${response.status}`;
    const errors = isErrors(failure?.errors) ? failure.errors : { "": message };
    throw new ApiError(response.status, `${label} failed (${response.status}): ${message}`, { endpoint: label, errors });
  }

  const parsedOutput = spec.output.parse(body);
  if (!parsedOutput.ok) {
    throw new ApiError(
      500,
      `[straightedge] the server returned invalid data for ${label}: ${describeErrors(parsedOutput.errors)} ` +
        "Fix: make the server handler return what the output schema declares (or update the schema on both sides).",
      { endpoint: label, errors: { "": "The server returned invalid data." } },
    );
  }
  return parsedOutput.value;
}

function unreachable(label: string, url: string, cause: unknown): ApiError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new ApiError(
    0,
    `[straightedge] ${label}: the server could not be reached at ${url} (${detail}). ` +
      "Fix: check that the server is running and that baseUrl points at it.",
    { endpoint: label, errors: { "": "The server could not be reached." }, cause },
  );
}

function isErrors(value: unknown): value is Errors {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((message) => typeof message === "string")
  );
}

/** "title: Required., tags.0: Too short." — for error messages. */
export function describeErrors(errors: Errors): string {
  return Object.entries(errors)
    .map(([path, message]) => (path === "" ? message : `${path}: ${message}`))
    .join(", ");
}

// --- Live events -------------------------------------------------------------------

/** What the server writes in each SSE `data:` line. */
export interface WireEvent {
  readonly api: string;
  readonly event: string;
  readonly data: unknown;
  /** Client id of the request that published it, null when published outside a request. */
  readonly origin: string | null;
}

interface Listener {
  readonly schema: Schema<unknown>;
  readonly handler: (data: unknown, meta: EventMeta) => void;
}

const FIRST_RETRY_MS = 250;
const MAX_RETRY_MS = 10_000;

const streams = new Map<string, EventStream>();

function streamFor(baseUrl: string, clientId: string, fetchImpl: typeof fetch): EventStream {
  const key = `${baseUrl} ${clientId}`;
  let stream = streams.get(key);
  if (stream === undefined) {
    stream = new EventStream(baseUrl, clientId, fetchImpl, () => streams.delete(key));
    streams.set(key, stream);
  }
  return stream;
}

// One SSE connection read with fetch + ReadableStream (EventSource does not exist in Node, and it cannot send
// headers). Reconnects with exponential backoff; events published while disconnected are lost, so a view that
// must be exact should reload its data when it matters.
class EventStream {
  readonly #baseUrl: string;
  readonly #clientId: string;
  readonly #fetch: typeof fetch;
  readonly #onEmpty: () => void;
  readonly #listeners = new Map<string, Set<Listener>>();
  #controller: AbortController | undefined;

  constructor(baseUrl: string, clientId: string, fetchImpl: typeof fetch, onEmpty: () => void) {
    this.#baseUrl = baseUrl;
    this.#clientId = clientId;
    this.#fetch = fetchImpl;
    this.#onEmpty = onEmpty;
  }

  listen(key: string, schema: Schema<unknown>, handler: (data: unknown, meta: EventMeta) => void): () => void {
    const listener: Listener = { schema, handler };
    let set = this.#listeners.get(key);
    if (set === undefined) {
      set = new Set();
      this.#listeners.set(key, set);
    }
    set.add(listener);
    if (this.#controller === undefined) this.#start();
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      const current = this.#listeners.get(key);
      current?.delete(listener);
      if (current?.size === 0) this.#listeners.delete(key);
      if (this.#listeners.size === 0) this.#stop();
    };
  }

  #start(): void {
    const controller = new AbortController();
    this.#controller = controller;
    void this.#run(controller.signal);
  }

  #stop(): void {
    this.#controller?.abort();
    this.#controller = undefined;
    this.#onEmpty();
  }

  async #run(signal: AbortSignal): Promise<void> {
    const url = `${this.#baseUrl}/${EVENTS_PATH}?client=${encodeURIComponent(this.#clientId)}`;
    let retryMs = FIRST_RETRY_MS;
    let reported = false;
    while (!signal.aborted) {
      try {
        const response = await this.#fetch(url, { headers: { accept: "text/event-stream" }, signal });
        const type = response.headers.get("content-type") ?? "";
        if (!response.ok || response.body === null || !type.startsWith("text/event-stream")) {
          await response.body?.cancel();
          if (!reported) {
            reported = true;
            console.error(
              `[straightedge] live events: ${url} answered ${response.status} (${type || "no content type"}), not an event stream. ` +
                "Fix: check baseUrl, and that the server is a Straightedge server (createServer from \"straightedge/server\"). Retrying.",
            );
          }
        } else {
          retryMs = FIRST_RETRY_MS;
          reported = false;
          await this.#read(response.body, signal);
        }
      } catch {
        // Unreachable or cut: retry below (an abort ends the loop).
      }
      if (signal.aborted) return;
      await sleep(retryMs, signal);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    }
  }

  async #read(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n?/g, "\n");
        let end = buffer.indexOf("\n\n");
        while (end !== -1) {
          this.#dispatch(buffer.slice(0, end));
          buffer = buffer.slice(end + 2);
          end = buffer.indexOf("\n\n");
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  #dispatch(block: string): void {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    if (data === "") return; // comments (heartbeats) and empty blocks
    let wire: WireEvent;
    try {
      wire = JSON.parse(data) as WireEvent;
    } catch {
      console.error(`[straightedge] live events: a message is not JSON and was ignored: ${data.slice(0, 200)}`);
      return;
    }
    const key = `${wire.api}.${wire.event}`;
    const listeners = this.#listeners.get(key);
    if (listeners === undefined) return;
    const meta: EventMeta = { fromThisTab: wire.origin !== null && wire.origin === this.#clientId };
    for (const listener of [...listeners]) {
      const parsed = listener.schema.parse(wire.data);
      if (!parsed.ok) {
        console.error(
          `[straightedge] live event ${key} does not match its schema (${describeErrors(parsed.errors)}); the handler was not called. ` +
            "Fix: publish data matching the event schema, and make sure browser and server share the same api definition.",
        );
        continue;
      }
      try {
        listener.handler(parsed.value, meta);
      } catch (error) {
        console.error(`[straightedge] a handler of the live event ${key} threw:`, error);
      }
    }
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}
