// The esbuild settings shared by the dev server and the production build, so both bundle the same way.
//
//   const entry = findEntry(appDir);                 // appDir/main.tsx, else appDir/main.ts
//   await esbuild.build(bundleOptions(entry, "production", outDir));

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { BuildOptions } from "esbuild";

/** The app's entry point: main.tsx if it exists, else main.ts. */
export function findEntry(appDir: string): string {
  for (const name of ["main.tsx", "main.ts"]) {
    const path = join(appDir, name);
    if (existsSync(path)) return path;
  }
  throw new Error(
    `[straightedge] No entry point in ${appDir}: expected main.tsx or main.ts. ` +
      `Fix: create ${join(appDir, "main.tsx")} (it assembles the features), or pass the right app folder.`
  );
}

export type BundleMode = "development" | "production";

export function bundleOptions(entry: string, mode: BundleMode, outDir: string): BuildOptions {
  const production = mode === "production";
  return {
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    outdir: outDir,
    entryNames: production ? "main-[hash]" : "main",
    jsx: "automatic",
    jsxImportSource: "straightedge",
    // Dev: maps next to the bundle, for the browser devtools. Production: a map file without the comment,
    // so sources are not advertised publicly (upload it to an error tracker if you use one).
    sourcemap: production ? "external" : "linked",
    minify: production,
    // Removes the dev-only code (src/hmr.ts) from the production bundle.
    define: production ? { "globalThis.__STRAIGHTEDGE_DEV__": "false" } : {},
    logLevel: "silent",
    metafile: production,
  };
}
