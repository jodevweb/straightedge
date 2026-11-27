// Forwards a URL prefix to another server (the app's API), streaming both ways.
//
//   const rule = parseProxyRule("/api=http://127.0.0.1:5190");   // { prefix: "/api", target: URL }
//   if (matchesPrefix(rule.prefix, "/api/tasks")) forward(rule, request, response);
//   // GET /api/tasks?x=1 → GET http://127.0.0.1:5190/api/tasks?x=1 (path kept as is)
//
// Nothing is buffered: a text/event-stream response reaches the browser event by event.

import { request as httpRequest } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

export interface ProxyRule {
  readonly prefix: string;
  readonly target: URL;
}

export function parseProxyRule(argument: string): ProxyRule {
  const separator = argument.indexOf("=");
  const prefix = argument.slice(0, separator).replace(/\/+$/, "");
  const target = argument.slice(separator + 1);
  const example = "--proxy /api=http://127.0.0.1:5190";
  if (separator === -1 || !prefix.startsWith("/") || prefix.length < 2) {
    throw new Error(`[straightedge] --proxy "${argument}": expected <prefix>=<url>. Fix: ${example}`);
  }
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    throw new Error(`[straightedge] --proxy "${argument}": "${target}" is not a URL. Fix: ${example}`);
  }
  if (url.protocol !== "http:") {
    throw new Error(`[straightedge] --proxy "${argument}": only http:// targets are supported. Fix: ${example}`);
  }
  return { prefix, target: url };
}

/** "/api" matches "/api", "/api/x" and "/api?x", not "/apis". */
export function matchesPrefix(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`);
}

export function forward(rule: ProxyRule, request: IncomingMessage, response: ServerResponse): void {
  const headers = { ...request.headers, host: rule.target.host };
  const upstream = httpRequest(
    {
      protocol: rule.target.protocol,
      hostname: rule.target.hostname,
      port: rule.target.port,
      method: request.method,
      path: request.url,
      headers,
    },
    (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      // Headers out now, and every chunk as it comes (server-sent events must not wait).
      response.flushHeaders();
      response.socket?.setNoDelay(true);
      upstreamResponse.pipe(response);
    }
  );
  upstream.on("error", (error: NodeJS.ErrnoException) => {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    response.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" }).end(
      `[straightedge] Proxy: could not reach ${rule.target.origin} for ${request.url ?? ""} (${error.code ?? error.message}). ` +
        `Fix: start that server, or change --proxy ${rule.prefix}=<url>.`
    );
  });
  // The browser went away (e.g. an EventSource closed): stop the upstream request too.
  response.on("close", () => upstream.destroy());
  request.pipe(upstream);
}
