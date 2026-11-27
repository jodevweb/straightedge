// Production build of an app: checks first, then a minified, hashed bundle.
//
//   const result = await buildApp({ root: ROOT, appDir: "examples/todo", outDir: "dist-app/todo" });
//   if (!result.ok) console.error(formatProblems(result.problems));
//   else console.log(formatSizes(result.files));
//
// Steps, in order (any problem stops the build, nothing is written):
//   1. tsc --noEmit on the app, 2. the architecture checker,
//   3. esbuild: main-<hash>.js (+ .map, not referenced by the bundle), 4. index.html rewritten from /main.js to
//   /main-<hash>.js, 5. the other static files of the app copied (everything except .ts / .tsx sources).
//
// outDir is emptied first, but only if it is empty or was made by a previous build (marker file): a wrong
// --out never deletes your files.

import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import * as esbuild from "esbuild";
import { bundleOptions, findEntry } from "./dev/bundle.ts";
import { checkArchitectureOf, checkTypesOnce } from "./dev/checks.ts";
import { displayPath } from "./dev/problems.ts";
import type { Problem } from "./dev/problems.ts";

export interface BuildOptions {
  readonly root: string;
  readonly appDir: string;
  readonly outDir: string;
  /** Folders outside the app that its features may import (code shared with a server). */
  readonly shared?: readonly string[];
}

export interface BuiltFile {
  /** Path relative to outDir, with "/" separators. */
  readonly path: string;
  readonly bytes: number;
  readonly gzipBytes: number;
}

export type BuildResult =
  | { readonly ok: true; readonly outDir: string; readonly bundle: string; readonly files: readonly BuiltFile[] }
  | { readonly ok: false; readonly problems: readonly Problem[] };

const MARKER = ".straightedge-build";
const SCRIPT_TAG = /(<script\b[^>]*\bsrc=["'])\/main\.js(["'])/;

export async function buildApp(options: BuildOptions): Promise<BuildResult> {
  const root = resolve(options.root);
  const appDir = resolve(root, options.appDir);
  const outDir = resolve(root, options.outDir);
  const entry = findEntry(appDir);

  const indexPath = join(appDir, "index.html");
  const html = existsSync(indexPath) ? await readFile(indexPath, "utf8") : null;
  if (html === null || !SCRIPT_TAG.test(html)) {
    return fail(root, indexPath, `${html === null ? "index.html is missing" : "index.html does not load /main.js"}.`,
      'add <script type="module" src="/main.js"></script> to the app\'s index.html (the build renames it).');
  }
  const outProblem = await checkOutDir(root, appDir, outDir);
  if (outProblem !== null) return { ok: false, problems: [outProblem] };

  const problems = [...checkTypesOnce(root, appDir), ...(await checkArchitectureOf(root, appDir, options.shared ?? []))];
  if (problems.length > 0) return { ok: false, problems };

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, MARKER), "Made by tools/build.ts: this folder is emptied by every build.\n");
  let result: esbuild.BuildResult;
  try {
    result = await esbuild.build({ ...bundleOptions(entry, "production", outDir), write: true });
  } catch (error) {
    const failure = error as esbuild.BuildFailure;
    return {
      ok: false,
      problems: (failure.errors ?? []).map((message) => ({
        source: "bundle" as const,
        file: message.location === null ? "(bundle)" : displayPath(root, message.location.file),
        ...(message.location === null ? {} : { line: message.location.line, column: message.location.column + 1 }),
        message: message.text,
      })),
    };
  }
  const outputs = Object.keys(result.metafile?.outputs ?? {});
  const bundlePath = outputs.find((path) => path.endsWith(".js"));
  if (bundlePath === undefined) return fail(root, entry, "esbuild produced no JavaScript file.", "report this bug.");
  const bundle = basename(bundlePath);

  await copyStatic(appDir, appDir, outDir);
  await writeFile(join(outDir, "index.html"), html.replace(SCRIPT_TAG, `$1/${bundle}$2`));

  return { ok: true, outDir, bundle, files: await sizes(outDir) };
}

function fail(root: string, file: string, message: string, fix: string): BuildResult {
  return { ok: false, problems: [{ source: "bundle", file: displayPath(root, file), message, fix }] };
}

async function checkOutDir(root: string, appDir: string, outDir: string): Promise<Problem | null> {
  const contains = (parent: string, child: string): boolean => child === parent || child.startsWith(parent + sep);
  if (contains(outDir, root) || contains(outDir, appDir) || contains(appDir, outDir)) {
    return {
      source: "bundle",
      file: displayPath(root, outDir),
      message: "the output folder overlaps the repository or the app folder.",
      fix: "pick a separate folder, e.g. --out dist-app/<app name>.",
    };
  }
  if (!existsSync(outDir)) return null;
  const entries = await readdir(outDir);
  if (entries.length === 0 || entries.includes(MARKER)) return null;
  return {
    source: "bundle",
    file: displayPath(root, outDir),
    message: `the output folder already contains files that a previous build did not make (no ${MARKER} file).`,
    fix: "delete or empty that folder yourself, or pick another one with --out.",
  };
}

/** Copies every file of the app except the code (bundled) and index.html (rewritten). */
async function copyStatic(appDir: string, dir: string, outDir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const source = join(dir, entry.name);
    if (entry.isDirectory()) {
      await copyStatic(appDir, source, outDir);
      continue;
    }
    if (/\.(ts|tsx|mts|cts)$/.test(entry.name) || entry.name === "tsconfig.json") continue;
    if (source === join(appDir, "index.html")) continue;
    const target = join(outDir, relative(appDir, source));
    await mkdir(dirname(target), { recursive: true });
    await cp(source, target);
  }
}

async function sizes(outDir: string, dir = outDir): Promise<BuiltFile[]> {
  const files: BuiltFile[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await sizes(outDir, path)));
    else if (entry.name !== MARKER) {
      const content = await readFile(path);
      files.push({
        path: relative(outDir, path).split(sep).join("/"),
        bytes: (await stat(path)).size,
        gzipBytes: gzipSync(content).length,
      });
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** The size report: one line per file, raw and gzip. */
export function formatSizes(files: readonly BuiltFile[]): string {
  const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} kB`;
  const total = "total (without .map)";
  const width = Math.max(...files.map((file) => file.path.length), total.length);
  const row = (path: string, raw: string, gzip: string): string =>
    `  ${path.padEnd(width)}  ${raw.padStart(9)}  ${gzip.padStart(9)}`;
  // The total is what browsers download: the source map is fetched only by the devtools.
  const shipped = files.filter((file) => !file.path.endsWith(".map"));
  const sum = (pick: (file: BuiltFile) => number): number => shipped.reduce((acc, file) => acc + pick(file), 0);
  return [
    row("file", "raw", "gzip"),
    ...files.map((file) => row(file.path, kb(file.bytes), kb(file.gzipBytes))),
    row(total, kb(sum((file) => file.bytes)), kb(sum((file) => file.gzipBytes))),
  ].join("\n");
}
