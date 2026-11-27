// Static files with a single-page-app fallback, shared by the dev server and scripts/preview.ts.
//
//   await serveStatic(appDir, "/tasks/a1", response, { transformHtml: injectClient });
//   // /style.css         → appDir/style.css
//   // /tasks/a1          → appDir/index.html (no extension: a page URL, the app's router reads the address)
//   // /missing.png       → 404 (a file with an extension is never replaced by the page)

import { readFile, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";

export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

export function contentType(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

export interface StaticOptions {
  /** Rewrites every HTML page before sending it (the dev server injects its client). */
  readonly transformHtml?: (html: string) => string;
  /** Cache-Control header for the files. Default "no-store". */
  readonly cacheControl?: (path: string) => string;
}

/** Serves urlPath from root. Returns false if nothing matched (the response is then a 404). */
export async function serveStatic(
  root: string,
  urlPath: string,
  response: ServerResponse,
  options: StaticOptions = {}
): Promise<boolean> {
  let filePath = normalize(join(root, urlPath));
  if (filePath !== root && !filePath.startsWith(root.endsWith(sep) ? root : root + sep)) {
    response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Forbidden");
    return true;
  }
  const found = await isFile(filePath);
  if (!found && (await isDirectory(filePath))) filePath = join(filePath, "index.html");
  else if (!found) {
    // A page URL of the single-page app: serve the app's index.html. Files (with an extension) stay a 404.
    if (extname(urlPath) !== "") {
      notFound(response, urlPath);
      return false;
    }
    filePath = join(root, "index.html");
  }
  let body: Buffer;
  try {
    body = await readFile(filePath);
  } catch {
    notFound(response, urlPath);
    return false;
  }
  const headers = {
    "Content-Type": contentType(filePath),
    "Cache-Control": options.cacheControl?.(filePath) ?? "no-store",
  };
  if (filePath.endsWith(".html") && options.transformHtml !== undefined) {
    response.writeHead(200, headers).end(options.transformHtml(body.toString("utf8")));
  } else {
    response.writeHead(200, headers).end(body);
  }
  return true;
}

function notFound(response: ServerResponse, urlPath: string): void {
  response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end(`Not found: ${urlPath}`);
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
