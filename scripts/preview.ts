// Serves a production build (npm run build:app), with the single-page-app fallback. No rebuild, no dev client.
//
//   node scripts/preview.ts dist-app/todo [--port 5182]

import { createServer } from "node:http";
import { resolve } from "node:path";
import { serveStatic } from "../tools/dev/static.ts";

const args = process.argv.slice(2);
const dir = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--port");
const portIndex = args.indexOf("--port");
const port = portIndex === -1 ? 5182 : Number(args[portIndex + 1]);
if (dir === undefined || !Number.isInteger(port)) {
  console.error("[straightedge] Usage: node scripts/preview.ts <build folder> [--port 5182], e.g. dist-app/todo");
  process.exit(2);
}
const root = resolve(dir);

const server = createServer((request, response) => {
  let path: string;
  try {
    path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
  } catch {
    // A malformed escape (%E0) would otherwise throw and stop the preview server.
    response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Malformed URL.");
    return;
  }
  // Hashed files never change: cache them for good. Everything else (index.html…) is revalidated.
  void serveStatic(root, path, response, {
    cacheControl: (file) => (/-[A-Z0-9]{8}\.js(\.map)?$/.test(file) ? "public, max-age=31536000, immutable" : "no-cache"),
  });
});
server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.error(`[straightedge] Port ${port} is already in use. Fix: node scripts/preview.ts ${dir} --port ${port + 1}`);
    process.exit(1);
  }
  throw error;
});
server.listen(port, "127.0.0.1", () => console.log(`Preview of ${dir}: http://localhost:${port}/`));
