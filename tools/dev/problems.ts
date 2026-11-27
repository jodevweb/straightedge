// The problems the dev server reports (terminal + browser overlay), and the parser of TypeScript's output.
//
//   const parser = new TscWatchParser(ROOT, (problems) => setProblems("typescript", problems));
//   tsc.stdout.on("data", (chunk) => parser.push(String(chunk)));
//
//   parseTscOutput(ROOT, "src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.")
//   // → [{ source: "typescript", file: "src/a.ts", line: 3, column: 7, message: "TS2322: Type 'string' ..." }]

import { isAbsolute, relative, resolve, sep } from "node:path";

export type ProblemSource = "typescript" | "architecture" | "bundle";

/** One problem, shown as "file:line message" (and the rule and the fix for architecture violations). */
export interface Problem {
  readonly source: ProblemSource;
  /** Path relative to the repository root, with "/" separators. */
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly message: string;
  /** Architecture violations only. */
  readonly rule?: string;
  readonly fix?: string;
}

/** A path relative to root, with "/" separators (absolute paths outside root stay absolute). */
export function displayPath(root: string, path: string): string {
  const absolute = isAbsolute(path) ? path : resolve(root, path);
  const rel = relative(root, absolute);
  return (rel.startsWith("..") ? absolute : rel).split(sep).join("/");
}

const DIAGNOSTIC = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;

/** The errors in a block of `tsc --pretty false` output. Continuation lines (indented) join their error. */
export function parseTscOutput(cwd: string, text: string): Problem[] {
  const problems: Problem[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const match = DIAGNOSTIC.exec(raw);
    if (match !== null) {
      const [, file = "", line = "0", column = "0", code = "", message = ""] = match;
      problems.push({
        source: "typescript",
        file: displayPath(cwd, file),
        line: Number(line),
        column: Number(column),
        message: `${code}: ${message}`,
      });
      continue;
    }
    const last = problems.at(-1);
    if (last !== undefined && /^\s+\S/.test(raw)) {
      problems[problems.length - 1] = { ...last, message: `${last.message}\n${raw.trim()}` };
    } else if (/error TS\d+:/.test(raw)) {
      // A global error without a file (e.g. a broken tsconfig).
      problems.push({ source: "typescript", file: "tsconfig", message: raw.trim() });
    }
  }
  return problems;
}

/**
 * Follows the output of `tsc --watch --preserveWatchOutput --pretty false`: each compilation ends with a line
 * "Found N errors. Watching for file changes."; the errors printed since the previous one are the new list.
 */
export class TscWatchParser {
  readonly #cwd: string;
  readonly #onResult: (problems: Problem[]) => void;
  #pending = "";
  #block: string[] = [];

  constructor(cwd: string, onResult: (problems: Problem[]) => void) {
    this.#cwd = cwd;
    this.#onResult = onResult;
  }

  push(chunk: string): void {
    this.#pending += chunk.replace(/\r\n/g, "\n");
    const lines = this.#pending.split("\n");
    this.#pending = lines.pop() ?? "";
    for (const line of lines) {
      if (/Starting (compilation in watch mode|incremental compilation)/.test(line)) {
        this.#block = [];
      } else if (/Found \d+ errors?\. Watching for file changes/.test(line)) {
        this.#onResult(parseTscOutput(this.#cwd, this.#block.join("\n")));
        this.#block = [];
      } else {
        this.#block.push(line);
      }
    }
  }
}

/** Terminal form of a list of problems. */
export function formatProblems(problems: readonly Problem[]): string {
  return problems
    .map((problem) => {
      const where = problem.line === undefined ? problem.file : `${problem.file}:${problem.line}:${problem.column ?? 1}`;
      const head = problem.rule === undefined ? `✖ ${where}` : `✖ [${problem.rule}] ${where}`;
      const fix = problem.fix === undefined ? "" : `\n    Fix: ${problem.fix}`;
      return `${head}\n    ${problem.message.replace(/\n/g, "\n    ")}${fix}`;
    })
    .join("\n");
}
