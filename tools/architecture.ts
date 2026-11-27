// Architecture checker: a dirty architecture does not pass `npm test`.
//
// Required layout of a Straightedge app:
//
//   my-app/
//     main.tsx                ← assembles the features, nothing else (main.ts also accepted)
//     features/
//       <name>/
//         index.ts            ← the only entry point: exports the feature, and nothing else
//         feature.ts          ← defineFeature: dependencies, inventory, exports
//         ...                 ← stores, components (.tsx), api: private
//
//   checkArchitecture("examples/todo", repoRoot)
//   checkArchitecture("examples/tracker/client", repoRoot, { shared: ["examples/tracker/shared"] })
//
// Shared directories (option shared) sit OUTSIDE the app and hold what the client app and the server both
// use: API definitions, schemas. The app may import any file in them; they import nothing but each other
// and "straightedge" (they run in the browser and in Node alike).
//
// Rules checked (each violation gives the file, the rule and the fix):
//   outside-feature      all code lives in a feature; at the root, only main.tsx (or main.ts)
//   framework-internals  the framework is imported only through its public entries: "straightedge",
//                        "straightedge/devtools", "straightedge/testing" (or a relative path to src/index.ts,
//                        src/devtools.ts, src/testing.ts); never "straightedge/server" from the client app
//   deep-import          another feature is entered only through its index.ts
//   feature-to-app       a feature never imports main.tsx or the app root
//   outside-app          no import of a file outside the app, the framework and the shared directories
//   shared-imports       a shared file imports only other shared files and "straightedge"
//   hidden-dependency    importing another feature requires declaring it in dependsOn
//   unused-dependency    a declared dependency must be used somewhere other than feature.ts
//   cycle                no circular dependency between features
//   entry-point          index.ts exports exactly one feature, named like its folder
//   inventory            every component and every store of a feature is listed in its inventory
//   styles               defineStyles only in features/<name>/styles.ts, with the scope "<name>"
//   global-css           the app's .css sheets declare no class, id or attribute selector
//   indirect-call        the framework factories (component, defineStore…) are called directly
//   dynamic-import       import() takes a literal path
//
// TypeScript code (.ts and .tsx) is read by the compiler (tools/source.ts), not by regular expressions:
// comments and strings do not count, and a rename (import { component as c }) hides nothing.

import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { isFeature } from "../src/feature.ts";
import type { AnyFeature } from "../src/feature.ts";
import { analyzeSources } from "./source.ts";
import type { SourceAnalysis } from "./source.ts";
// The features are loaded (import()) to read their inventory: their .tsx components need the JSX hook.
import "./tsx-register.ts";

export type Rule =
  | "outside-feature"
  | "framework-internals"
  | "deep-import"
  | "feature-to-app"
  | "outside-app"
  | "shared-imports"
  | "hidden-dependency"
  | "unused-dependency"
  | "cycle"
  | "entry-point"
  | "inventory"
  | "styles"
  | "global-css"
  | "indirect-call"
  | "dynamic-import";

export interface Violation {
  readonly rule: Rule;
  /** Path relative to the app root. */
  readonly file: string;
  readonly message: string;
  readonly fix: string;
}

export interface ArchitectureReport {
  readonly violations: readonly Violation[];
  /** The loaded features (empty if violations prevent loading them). */
  readonly features: readonly AnyFeature[];
}

interface SourceFile {
  readonly path: string;
  readonly owner: string | null; // feature name, or null for the app root
  readonly imports: readonly string[]; // resolved absolute paths (relative imports only)
  readonly analysis: SourceAnalysis;
}

export interface CheckOptions {
  /**
   * Directories outside the app that its code may import: what the client app and the server share
   * (API definitions, schemas). Their files may only import each other and "straightedge".
   */
  readonly shared?: readonly string[];
}

async function listFiles(dir: string, extensions: readonly string[]): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(path, extensions)));
    else if (extensions.some((extension) => entry.name.endsWith(extension))) files.push(path);
  }
  return files;
}

const CODE = [".ts", ".tsx"];

/** The package entries an app may import ("straightedge/jsx-runtime" is the one the compiler adds for JSX). */
const PUBLIC_ENTRIES = new Set([
  "straightedge",
  "straightedge/devtools",
  "straightedge/testing",
  "straightedge/jsx-runtime",
  "straightedge/jsx-dev-runtime",
]);
const SERVER_ENTRY = "straightedge/server";
const SERVER_FIX =
  "server code lives outside the client app: put it in its own folder next to the app (e.g. my-project/server), " +
  "and share the API definitions and schemas through a shared directory (checkArchitecture option shared, " +
  "or node scripts/check.ts <app> --shared <dir>).";
const PUBLIC_FIX =
  'import from "straightedge" (the public API), "straightedge/devtools" (the devtools) or "straightedge/testing" (tests).';

/** Bare specifiers of the framework package: "straightedge", "straightedge/…". */
function isFrameworkPackage(specifier: string): boolean {
  return specifier === "straightedge" || specifier.startsWith("straightedge/");
}

/** The selectors of a CSS sheet that target a class, an id or an attribute. */
function scopedSelectors(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: string[] = [];
  for (const match of text.matchAll(/([^{};]*)\{/g)) {
    const prelude = (match[1] ?? "").trim();
    if (prelude.startsWith("@")) continue; // @media, @supports…: their content is examined separately
    if (/[.#[]/.test(prelude)) found.push(prelude);
  }
  return found;
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function inside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir + sep);
}

/**
 * Checks the app located in appRoot. frameworkRoot = the folder containing src/index.ts.
 */
export async function checkArchitecture(
  appRoot: string,
  frameworkRoot: string,
  options: CheckOptions = {}
): Promise<ArchitectureReport> {
  const app = resolve(appRoot);
  const frameworkSrc = resolve(frameworkRoot, "src");
  // The framework's public entry points, for relative imports (same as PUBLIC_ENTRIES): the API, the devtools
  // (kept separate so apps can leave them out) and the test helpers.
  const frameworkEntries = new Set(["index.ts", "devtools.ts", "testing.ts"].map((file) => join(frameworkSrc, file)));
  const frameworkServer = join(frameworkSrc, "server.ts");
  const sharedDirs = (options.shared ?? []).map((dir) => resolve(dir));
  for (const dir of sharedDirs) {
    if (inside(dir, app) || inside(app, dir)) {
      throw new Error(
        `[straightedge] shared directory ${dir} overlaps the app ${app}. ` +
          "Fix: a shared directory sits outside the app (e.g. my-project/shared next to my-project/client)."
      );
    }
    if (!(await isDirectory(dir))) {
      throw new Error(`[straightedge] shared directory ${dir} does not exist. Fix: pass an existing folder in shared.`);
    }
  }
  const isShared = (path: string): boolean => sharedDirs.some((dir) => inside(path, dir));
  const featuresDir = join(app, "features");
  const violations: Violation[] = [];
  const rel = (path: string): string => relative(app, path).split(sep).join("/");
  const report = (rule: Rule, file: string, message: string, fix: string): void => {
    violations.push({ rule, file: rel(file), message, fix });
  };

  const featureNames = (await isDirectory(featuresDir))
    ? (await readdir(featuresDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)
    : [];
  const featureOf = (path: string): string | null => {
    if (!inside(path, featuresDir)) return null;
    return relative(featuresDir, path).split(sep)[0] ?? null;
  };
  const indexOf = (feature: string): string => join(featuresDir, feature, "index.ts");

  // 1. Read every file with the compiler: imports, calls to the framework factories.
  const paths = await listFiles(app, CODE);
  const sharedPaths = (await Promise.all(sharedDirs.map((dir) => listFiles(dir, CODE)))).flat();
  const analyses = analyzeSources([...paths, ...sharedPaths], frameworkSrc);
  const relativeImports = (path: string, analysis: SourceAnalysis): string[] =>
    analysis.imports.filter((specifier) => specifier.startsWith(".")).map((specifier) => resolve(dirname(path), specifier));

  // 1a. Shared files run in the browser and on the server: they import only each other and "straightedge".
  for (const path of sharedPaths) {
    const analysis = analyses.get(path);
    if (analysis === undefined) continue;
    for (const specifier of analysis.imports) {
      if (specifier === "straightedge") continue;
      if (specifier.startsWith(".") && isShared(resolve(dirname(path), specifier))) continue;
      report(
        "shared-imports",
        path,
        `this shared file imports "${specifier}".`,
        'shared code runs in the browser and on the server: import only other shared files and "straightedge". ' +
          "Move what needs this import into the client app or into the server."
      );
    }
  }

  const files: SourceFile[] = [];
  for (const path of paths) {
    const analysis = analyses.get(path);
    if (analysis === undefined) continue;
    files.push({ path, owner: featureOf(path), imports: relativeImports(path, analysis), analysis });

    // The framework imported by its package name.
    for (const specifier of analysis.imports.filter(isFrameworkPackage)) {
      if (PUBLIC_ENTRIES.has(specifier)) continue;
      if (specifier === SERVER_ENTRY) {
        report("framework-internals", path, `imports "${SERVER_ENTRY}" into the client app.`, SERVER_FIX);
      } else {
        report("framework-internals", path, `imports "${specifier}", which is not a public entry of the framework.`, PUBLIC_FIX);
      }
    }

    for (const use of analysis.indirect) {
      report(
        "indirect-call",
        path,
        `line ${use.line}: ${use.factory} is used without being called directly (copied, passed as an argument…).`,
        `call ${use.factory}({ ... }) directly: otherwise what it creates escapes the inventory and the contracts.`
      );
    }
    for (const line of analysis.computedImports) {
      report(
        "dynamic-import",
        path,
        `line ${line}: import() receives a computed path.`,
        'write the path literally, import("./file.ts"): a computed path cannot be checked.'
      );
    }
  }

  // 2. Rules on files and imports.
  const usedFeatures = new Map<string, Set<string>>(); // feature -> imported features (outside feature.ts)
  const importedFeatures = new Map<string, Set<string>>(); // feature -> all imported features
  for (const name of featureNames) {
    usedFeatures.set(name, new Set());
    importedFeatures.set(name, new Set());
  }

  for (const file of files) {
    if (file.owner === null && file.path !== join(app, "main.tsx") && file.path !== join(app, "main.ts")) {
      report(
        "outside-feature",
        file.path,
        "this file belongs to no feature.",
        "move it into features/<name>/. At the app root, only main.tsx is allowed: it assembles the features."
      );
    }

    for (const target of file.imports) {
      if (inside(target, frameworkSrc)) {
        if (target === frameworkServer) {
          report("framework-internals", file.path, "imports the framework's server entry (src/server.ts) into the client app.", SERVER_FIX);
        } else if (!frameworkEntries.has(target)) {
          report(
            "framework-internals",
            file.path,
            `imports an internal framework file (${relative(frameworkRoot, target).split(sep).join("/")}).`,
            PUBLIC_FIX
          );
        }
        continue;
      }
      if (isShared(target)) continue; // API definitions and schemas shared with the server
      if (!inside(target, app)) {
        report(
          "outside-app",
          file.path,
          `imports a file outside the app (${target}).`,
          "keep all of the app's code in its folder. Code shared with the server goes in a shared directory (option shared)."
        );
        continue;
      }

      const targetFeature = featureOf(target);
      if (targetFeature === null) {
        if (file.owner !== null) {
          report(
            "feature-to-app",
            file.path,
            `feature "${file.owner}" imports ${rel(target)}, at the app root.`,
            "a feature never depends on the app that assembles it. Move the shared code into a feature."
          );
        }
        continue;
      }
      if (targetFeature === file.owner) continue; // import within the feature

      if (target !== indexOf(targetFeature)) {
        report(
          "deep-import",
          file.path,
          `imports ${rel(target)}: an internal file of feature "${targetFeature}".`,
          `import features/${targetFeature}/index.ts, and use what the feature puts in its exports.`
        );
      }
      if (file.owner !== null) {
        importedFeatures.get(file.owner)?.add(targetFeature);
        if (!file.path.endsWith(`${sep}feature.ts`)) usedFeatures.get(file.owner)?.add(targetFeature);
      }
    }
  }

  // 2b. Styles: a single place per feature, and no global classes.
  for (const file of files) {
    const calls = file.analysis.calls.filter((call) => call.factory === "defineStyles");
    if (calls.length === 0) continue;
    const expectedPath = file.owner === null ? null : join(featuresDir, file.owner, "styles.ts");
    if (file.path !== expectedPath) {
      report(
        "styles",
        file.path,
        "defineStyles is called outside a feature's styles.ts file.",
        file.owner === null
          ? "move these styles into the feature that uses them: features/<name>/styles.ts."
          : `move these styles into features/${file.owner}/styles.ts: a feature declares all its styles in one place.`
      );
      continue;
    }
    if (calls.length > 1) {
      report("styles", file.path, "defineStyles is called several times.", "group all of the feature's classes in a single defineStyles.");
    }
    for (const call of calls) {
      if (call.name !== file.owner) {
        report(
          "styles",
          file.path,
          call.name === null
            ? `line ${call.line}: the defineStyles scope is not a literal string.`
            : `line ${call.line}: scope "${call.name}" does not match feature "${file.owner}".`,
          `write defineStyles("${file.owner}", { ... }): the scope is the feature's name.`
        );
      }
    }
  }
  for (const path of await listFiles(app, [".css"])) {
    const selectors = scopedSelectors(await readFile(path, "utf8"));
    if (selectors.length > 0) {
      report(
        "global-css",
        path,
        `this global sheet targets classes, ids or attributes: ${selectors.join(" | ")}.`,
        "a global sheet only holds tokens (:root) and base tag styles. Declare the rest in the styles.ts of the feature concerned."
      );
    }
  }

  // 3. Cycles (on actual imports: a cycle would even prevent loading the features).
  const cycle = findCycle(importedFeatures);
  if (cycle !== null) {
    report(
      "cycle",
      indexOf(cycle[0] ?? ""),
      `circular dependency: ${cycle.join(" → ")}.`,
      "extract what the two features share into a third feature, which both will depend on."
    );
    return { violations, features: [] };
  }

  // 4. Load each feature through its entry point. Keep going even if one of them fails:
  //    the report must list every problem at once.
  const features: AnyFeature[] = [];
  const loaded = new Map<string, AnyFeature>(); // folder name -> feature
  for (const name of featureNames) {
    const index = indexOf(name);
    if (!files.some((file) => file.path === index)) {
      report(
        "entry-point",
        join(featuresDir, name),
        `feature "${name}" has no index.ts.`,
        `create features/${name}/index.ts that exports only the feature: export { ${name} } from "./feature.ts";`
      );
      continue;
    }
    let module: Record<string, unknown>;
    try {
      module = (await import(pathToFileURL(index).href)) as Record<string, unknown>;
    } catch (error) {
      report("entry-point", index, `cannot load the feature: ${String(error)}.`, "fix the error above.");
      continue;
    }
    const exported = Object.values(module);
    const found = exported.filter(isFeature);
    if (exported.length !== 1 || found.length !== 1) {
      report(
        "entry-point",
        index,
        `index.ts must export exactly one feature, it exports: ${Object.keys(module).join(", ") || "nothing"}.`,
        `export only the feature: export { ${name} } from "./feature.ts"; — everything else goes through its exports.`
      );
    }
    const feature = found[0];
    if (feature === undefined) continue;
    if (feature.name !== name) {
      report("entry-point", index, `the feature is named "${feature.name}" but its folder "${name}".`, "give the feature and its folder the same name.");
    }
    loaded.set(name, feature);
    features.push(feature);
  }
  // Compare dependencies by folder, even if a feature name is wrong
  // (that error is already reported above: no need to report it twice).
  const folderOf = new Map([...loaded].map(([folder, feature]) => [feature.name, folder]));

  // 5. Declared vs actual dependencies, and inventory.
  for (const [name, feature] of loaded) {
    const declared = new Set(feature.dependsOn.map((dependency) => folderOf.get(dependency) ?? dependency));
    for (const imported of importedFeatures.get(name) ?? []) {
      if (!declared.has(imported)) {
        report(
          "hidden-dependency",
          join(featuresDir, name, "feature.ts"),
          `feature "${name}" imports feature "${imported}" without declaring it.`,
          `add it to dependsOn in features/${name}/feature.ts.`
        );
      }
    }
    for (const dependency of declared) {
      if (!(usedFeatures.get(name) ?? new Set()).has(dependency)) {
        report(
          "unused-dependency",
          join(featuresDir, name, "feature.ts"),
          `feature "${name}" declares a dependency on "${dependency}" without using it.`,
          "remove it from dependsOn: a declared dependency must match a real need."
        );
      }
    }

    // Inventory: every component({ name }) and defineStore({ name }) in the folder must be declared.
    const listedComponents = new Set(feature.components.map((contract) => contract.name));
    const listedStores = new Set(feature.stores.map((store) => store.name));
    for (const file of files.filter((candidate) => candidate.owner === name)) {
      for (const call of file.analysis.calls) {
        if (call.factory !== "component" && call.factory !== "defineStore") continue;
        const what = call.factory === "component" ? "component" : "store";
        const list = call.factory === "component" ? "components" : "stores";
        if (call.name === null) {
          report(
            "inventory",
            file.path,
            `line ${call.line}: the name of this ${what} is not a literal string.`,
            `write name: "MyName" directly: a computed name cannot be compared with the inventory.`
          );
        } else if (!(call.factory === "component" ? listedComponents : listedStores).has(call.name)) {
          report("inventory", file.path, `${what} "${call.name}" is not in the ${list} of feature "${name}".`, `add it to ${list} in feature.ts.`);
        }
      }
    }
  }

  // Outside features (main.tsx), we assemble: no component or store is created there.
  for (const file of files.filter((candidate) => candidate.owner === null)) {
    for (const call of file.analysis.calls) {
      if (call.factory !== "component" && call.factory !== "defineStore") continue;
      report(
        "inventory",
        file.path,
        `line ${call.line}: ${call.factory} is called outside a feature.`,
        "create it in a feature (npm run new:feature -- <name> --component X), export it, and use it here."
      );
    }
  }

  return { violations, features };
}

function findCycle(graph: ReadonlyMap<string, ReadonlySet<string>>): string[] | null {
  const visiting = new Set<string>();
  const done = new Set<string>();
  const path: string[] = [];

  function visit(node: string): string[] | null {
    if (done.has(node)) return null;
    if (visiting.has(node)) return [...path.slice(path.indexOf(node)), node];
    visiting.add(node);
    path.push(node);
    for (const next of graph.get(node) ?? []) {
      const found = visit(next);
      if (found !== null) return found;
    }
    path.pop();
    visiting.delete(node);
    done.add(node);
    return null;
  }

  for (const node of graph.keys()) {
    const found = visit(node);
    if (found !== null) return found;
  }
  return null;
}

export function formatViolations(violations: readonly Violation[]): string {
  return violations
    .map((violation) => `✖ [${violation.rule}] ${violation.file}\n    ${violation.message}\n    Fix: ${violation.fix}`)
    .join("\n");
}
