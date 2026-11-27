// Node module hook: runs .tsx files (JSX) the way tsc compiles them.
//
//   node --import ./tools/tsx-register.ts --test "test/**/*.test.tsx"
//
// Node 24 strips the types of .ts files by itself, but it cannot run JSX. This hook gives every .tsx file to
// esbuild (transformSync), with the same JSX settings as tsconfig.json: "jsx": "automatic" (= "react-jsx")
// and "jsxImportSource": "straightedge", so <div /> becomes jsx("div", {}) from "straightedge/jsx-runtime".
// .ts files are not touched: Node keeps stripping their types itself. The source map is inline, so
// stack traces point to the .tsx lines.
//
// Registered by tools/tsx-register.ts (register() from node:module); never import this file directly.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

interface LoadContext {
  readonly format?: string | null | undefined;
}
interface LoadResult {
  readonly format: string;
  readonly source?: string | ArrayBuffer | Uint8Array | undefined;
  readonly shortCircuit?: boolean;
}
type NextLoad = (url: string, context?: LoadContext) => LoadResult | Promise<LoadResult>;

function isTsx(url: string): boolean {
  if (!url.startsWith("file:")) return false;
  return new URL(url).pathname.endsWith(".tsx");
}

export async function load(url: string, context: LoadContext, nextLoad: NextLoad): Promise<LoadResult> {
  if (!isTsx(url)) return nextLoad(url, context);
  const path = fileURLToPath(url);
  const source = await readFile(path, "utf8");
  const result = transformSync(source, {
    loader: "tsx",
    jsx: "automatic",
    jsxImportSource: "straightedge",
    format: "esm",
    target: "es2022",
    sourcemap: "inline",
    sourcefile: path,
    // Same import semantics as tsc with verbatimModuleSyntax: an import without `type` is kept.
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
  });
  return { format: "module", source: result.code, shortCircuit: true };
}
