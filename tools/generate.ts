// Feature generator: the correct starting point, so nobody (not even the AI) starts from a copy-paste.
//
//   npm run new:feature -- <name> [--store] [--component Name]...
//   npm run new:feature -- profile
//   npm run new:feature -- profile --store --component ProfileCard --component ProfileMenu
//
// Creates features/<name>/ with:
//   index.ts       the only entry point (exports the feature, nothing else)
//   feature.ts     defineFeature: dependencies, inventory, exports
//   styles.ts      defineStyles("<name>", ...): the feature's only classes
//   store.ts       (--store) the state and its actions
//   components/X.tsx (--component X) a component written in JSX, already in the inventory and the exports
//
// Framework imports go through the package name ("straightedge"), as in any app.
// The result follows every rule of tools/architecture.ts and strict tsc: test/generate.test.ts checks both.

import { mkdir, writeFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export interface FeatureOptions {
  /** Feature name = folder name (lowercase letters, digits, dashes). */
  readonly name: string;
  readonly store: boolean;
  /** Component names, in PascalCase. */
  readonly components: readonly string[];
}

export interface GeneratedFile {
  /** Path relative to the feature folder. */
  readonly path: string;
  readonly content: string;
}

const FEATURE_NAME = /^[a-z][a-z0-9-]*$/;
const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;

/** "user-profile" → "userProfile" */
function camel(name: string): string {
  return name.replace(/-([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
}

/** "user-profile" → "UserProfile" */
function pascal(name: string): string {
  const value = camel(name);
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Input errors, each with its fix. Empty if everything is fine. */
export function validateOptions(options: FeatureOptions): string[] {
  const errors: string[] = [];
  if (!FEATURE_NAME.test(options.name)) {
    errors.push(`invalid feature name "${options.name}". Fix: lowercase letters, digits and dashes, e.g. "profile" or "user-profile".`);
  }
  const seen = new Set<string>();
  for (const component of options.components) {
    if (!COMPONENT_NAME.test(component)) {
      errors.push(`invalid component name "${component}". Fix: PascalCase, e.g. "ProfileCard".`);
    }
    if (seen.has(component)) errors.push(`component "${component}" requested twice. Fix: list each component once.`);
    seen.add(component);
  }
  return errors;
}

/** The framework, as apps import it. */
const FRAMEWORK = "straightedge";

/** The file contents, without writing anything. */
export function generateFeature(options: FeatureOptions): GeneratedFile[] {
  const { name, store, components } = options;
  const featureId = camel(name);
  const storeId = `${featureId}Store`;
  const files: GeneratedFile[] = [];

  files.push({
    path: "index.ts",
    content: `// The only entry point of feature "${name}". Add nothing here: what is public goes through exports.
export { ${featureId} } from "./feature.ts";
`,
  });

  const imports = [`import { defineFeature } from "${FRAMEWORK}";`];
  if (store) imports.push(`import { ${storeId} } from "./store.ts";`);
  for (const component of components) imports.push(`import { ${component} } from "./components/${component}.tsx";`);
  const list = (items: readonly string[]): string => `[${items.join(", ")}]`;
  files.push({
    path: "feature.ts",
    content: `${imports.join("\n")}

export const ${featureId} = defineFeature({
  name: "${name}",
  // The features this one needs. A declared dependency must be used (rule unused-dependency),
  // and every imported feature must be declared (rule hidden-dependency).
  dependsOn: [],
  stores: ${list(store ? [storeId] : [])},
  components: ${list(components)},
  // What other features and main.ts can use. Everything else is private.
  exports: {${components.length === 0 ? "" : ` ${components.join(", ")} `}},
});
`,
  });

  files.push({
    path: "styles.ts",
    content: `import { defineStyles } from "${FRAMEWORK}";

// The only classes of feature "${name}", prefixed "${name}-". Values are explicit strings ("8px").
export const styles = defineStyles("${name}", {
  root: { display: "flex", flexDirection: "column", gap: "8px" },
});
`,
  });

  if (store) {
    files.push({
      path: "store.ts",
      content: `import { defineStore } from "${FRAMEWORK}";

interface ${pascal(name)}State {
  // The state values, e.g.: readonly items: readonly Item[];
}

const initialState: ${pascal(name)}State = {};

export const ${storeId} = defineStore({
  name: "${name}",
  // reads / calls: state and actions of other features (declare them in dependsOn too).
  state: initialState,
  // derived: (state) => ({ ... }),          computed values, read-only
  actions: () => ({
    // The only allowed changes to the state, synchronous. E.g.: rename(title: string) { state.title.set(title); }
  }),
  // tasks: ({ task }) => ({ ... }),         async work: onStart → run → onSuccess / onError
});
`,
    });
  }

  for (const component of components) {
    files.push({
      path: `components/${component}.tsx`,
      content: `import { component } from "${FRAMEWORK}";
import { styles } from "../styles.ts";

export const ${component} = component({
  name: "${component}",
  // reads: { ... },   store state and derived values the view reads: read.x.get()
  // calls: { ... },   store actions the view triggers: call.x()
  // local: { ... },   state owned by each instance, with its initial values: local.x.get() / local.x.set(v)
  // actions: ({ local }) => ({ ... }),   named changes of several local values at once: call.x()
  view: () => <section class={styles.root}>${component}</section>,
});
`,
    });
  }

  return files;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Writes the feature into appRoot/features/<name>. Never overwrites anything. Returns the created paths. */
export async function writeFeature(appRoot: string, options: FeatureOptions): Promise<string[]> {
  const errors = validateOptions(options);
  if (errors.length > 0) throw new Error(errors.join("\n"));

  const featureDir = join(resolve(appRoot), "features", options.name);
  if (await exists(featureDir)) {
    throw new Error(
      `feature "${options.name}" already exists (${featureDir}). ` +
        "Fix: pick another name, or add what you need by hand in that folder."
    );
  }

  const written: string[] = [];
  for (const file of generateFeature(options)) {
    const path = join(featureDir, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.content, { flag: "wx" }); // wx: fails if the file exists
    written.push(path);
  }
  return written;
}
