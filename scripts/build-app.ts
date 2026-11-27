// Production build of an app (see tools/build.ts): type check + architecture check, then a minified, hashed bundle.
//
//   npm run build:app -- examples/todo [--out dist-app/todo]
//   node scripts/preview.ts dist-app/todo          # to try the result

import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, formatSizes } from "../tools/build.ts";
import { formatProblems } from "../tools/dev/problems.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const USAGE = "npm run build:app -- <appDir> [--out dist-app/<name>] [--shared dir]...";

const args = process.argv.slice(2);
let appDir: string | undefined;
let outDir: string | undefined;
const shared: string[] = [];
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index] ?? "";
  if (arg === "--out") {
    outDir = args[index + 1];
    index += 1;
    if (outDir === undefined) {
      console.error(`[straightedge] --out needs a folder. Usage: ${USAGE}`);
      process.exit(2);
    }
  } else if (arg === "--shared") {
    const dir = args[index + 1];
    index += 1;
    if (dir === undefined) {
      console.error(`[straightedge] --shared needs a folder. Usage: ${USAGE}`);
      process.exit(2);
    }
    shared.push(dir);
  } else if (arg.startsWith("--")) {
    console.error(`[straightedge] Unknown option ${arg}. Usage: ${USAGE}`);
    process.exit(2);
  } else {
    appDir = arg;
  }
}
if (appDir === undefined) {
  console.error(`[straightedge] Which app? Usage: ${USAGE}`);
  process.exit(2);
}
outDir ??= `dist-app/${basename(appDir)}`;

const started = Date.now();
const result = await buildApp({ root: ROOT, appDir, outDir, shared });
if (!result.ok) {
  console.error(`✖ Build of ${appDir} failed, ${result.problems.length} problem(s):\n${formatProblems(result.problems)}`);
  process.exit(1);
}
console.log(`✔ Built ${appDir} → ${outDir} in ${Date.now() - started} ms (bundle: ${result.bundle})`);
console.log(formatSizes(result.files));
console.log(`Try it: node scripts/preview.ts ${outDir}`);
