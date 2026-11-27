// The checks run by the dev server and the production build: TypeScript 7 (--noEmit) and the architecture checker.
//
//   const stop = watchTypes(ROOT, appDir, (problems) => ...);   // tsc --watch, one callback per compilation
//   const problems = checkTypesOnce(ROOT, appDir);              // tsc once (production build)
//   const violations = await checkArchitectureOf(ROOT, appDir); // in a child process, see below
//
// The type check covers the app only (and what it imports, e.g. src/), through a tsconfig generated under
// node_modules/.cache/straightedge/ (not .tmp/, which test/generate.test.ts deletes).

import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { displayPath, parseTscOutput, TscWatchParser } from "./problems.ts";
import type { Problem } from "./problems.ts";

// Resolved through package.json: TypeScript 7 does not export bin/tsc as a module.
const TSC = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin", "tsc");
const WORKER = fileURLToPath(new URL("./architecture-worker.ts", import.meta.url));
/** Printed by the worker before its JSON result (the features it loads may print to stdout too). */
export const ARCHITECTURE_MARKER = "@@straightedge-architecture@@";

/** Writes a tsconfig that extends the repository's and includes only the app. Returns its path. */
export function writeAppTsconfig(root: string, appDir: string): string {
  const dir = join(root, "node_modules", ".cache", "straightedge");
  mkdirSync(dir, { recursive: true });
  const name = relative(root, resolve(appDir)).replace(/[\\/:]+/g, "_") || basename(appDir);
  const path = join(dir, `tsconfig.${name}.json`);
  const config = {
    extends: join(root, "tsconfig.json").split("\\").join("/"),
    compilerOptions: { noEmit: true },
    include: [resolve(appDir).split("\\").join("/")],
  };
  writeFileSync(path, JSON.stringify(config, null, 2));
  return path;
}

/** Runs tsc once on the app. */
export function checkTypesOnce(root: string, appDir: string): Problem[] {
  const config = writeAppTsconfig(root, appDir);
  const result = spawnSync(process.execPath, [TSC, "-p", config, "--pretty", "false"], { cwd: root, encoding: "utf8" });
  const problems = parseTscOutput(root, `${result.stdout}\n${result.stderr}`);
  if (result.status !== 0 && problems.length === 0) {
    return [{ source: "typescript", file: "tsconfig", message: `tsc failed: ${result.stderr || result.stdout}` }];
  }
  return problems;
}

/** Starts tsc --watch on the app. Calls onResult after every compilation. Returns a function that stops it. */
export function watchTypes(root: string, appDir: string, onResult: (problems: Problem[]) => void): () => void {
  const config = writeAppTsconfig(root, appDir);
  const parser = new TscWatchParser(root, onResult);
  const tsc: ChildProcess = spawn(
    process.execPath,
    [TSC, "--watch", "--preserveWatchOutput", "--pretty", "false", "-p", config],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] }
  );
  tsc.stdout?.on("data", (chunk: Buffer) => parser.push(chunk.toString("utf8")));
  tsc.stderr?.on("data", (chunk: Buffer) => parser.push(chunk.toString("utf8")));
  // Windows does not stop children with their parent: without this, a crashed dev server leaves tsc running.
  const kill = (): void => {
    tsc.kill();
  };
  process.once("exit", kill);
  return () => {
    process.off("exit", kill);
    kill();
  };
}

/**
 * Runs the architecture checker (tools/architecture.ts) on the app, in a child process: the checker imports
 * the features, and a fresh process is the only way to see the new code (Node caches ES modules).
 */
export function checkArchitectureOf(root: string, appDir: string, shared: readonly string[] = []): Promise<Problem[]> {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [...process.execArgv, WORKER, resolve(appDir), root, ...shared.map((dir) => resolve(root, dir))], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    child.on("close", () => {
      const marker = stdout.lastIndexOf(ARCHITECTURE_MARKER);
      if (marker === -1) {
        resolvePromise([
          {
            source: "architecture",
            file: displayPath(root, appDir),
            message: `The architecture checker crashed: ${(stderr || stdout).trim().slice(0, 2000)}`,
          },
        ]);
        return;
      }
      const violations = JSON.parse(stdout.slice(marker + ARCHITECTURE_MARKER.length)) as {
        rule: string;
        file: string;
        message: string;
        fix: string;
      }[];
      resolvePromise(
        violations.map((violation) => {
          const line = /^line (\d+):/.exec(violation.message)?.[1];
          return {
            source: "architecture" as const,
            file: displayPath(root, join(appDir, violation.file)),
            ...(line === undefined ? {} : { line: Number(line) }),
            message: violation.message,
            rule: violation.rule,
            fix: violation.fix,
          };
        })
      );
    });
  });
}
