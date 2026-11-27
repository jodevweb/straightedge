// State-preserving reload (dev only). Internal: NOT exported from src/index.ts.
//
//   // dev client, before a code-change reload:
//   const saved = globalThis.__STRAIGHTEDGE_HMR__?.snapshot();   // { todos: { todos: [...], filter: "all" } }
//   sessionStorage.setItem("straightedge:hmr", JSON.stringify(saved));
//   location.reload();
//
//   // dev client, at boot, before the app module runs:
//   globalThis.__STRAIGHTEDGE_DEV__ = true;
//   globalThis.__STRAIGHTEDGE_RESTORE__ = saved;
//   // → each defineStore({ name: "todos", ... }) starts from saved.todos instead of its initial state.
//
// Rules (a reviewer can predict exactly what comes back):
//   - Everything is off unless globalThis.__STRAIGHTEDGE_DEV__ === true (set only by the dev server's client;
//     the production build replaces it with false, so this code is removed).
//   - A saved state is used only if its keys are exactly the keys of the store's initial state. Otherwise the
//     store starts from its initial state and a warning gives the reason (renamed or added state keys).
//   - Values must be JSON values (plain objects, arrays, strings, finite numbers, booleans, null). A store with
//     any other value (Date, Map, class instance, undefined, function…) is not saved, with a warning naming it.
//   - Only store state comes back. Task statuses start idle, local component state (`local: { ... }`) is lost,
//     derived values are recomputed.

/** The globals shared by the dev client and the framework. */
export interface DevGlobals {
  __STRAIGHTEDGE_DEV__?: boolean;
  __STRAIGHTEDGE_RESTORE__?: Record<string, unknown>;
  __STRAIGHTEDGE_HMR__?: {
    readonly snapshot: () => Record<string, Record<string, unknown>>;
    /** Names of the stores that started from a saved state during this page load. */
    readonly restored: string[];
    /** Names of the stores whose saved state was ignored, with the reason. */
    readonly ignored: string[];
  };
}

const devGlobals = globalThis as DevGlobals;

interface RegisteredStore {
  /** Reads the current value of every state key, without tracking. */
  readonly read: () => Record<string, unknown>;
}

const registry = new Map<string, RegisteredStore>();
const duplicates = new Set<string>();

function isDev(): boolean {
  // Written as globalThis.__STRAIGHTEDGE_DEV__ on purpose: the production build replaces exactly this
  // expression with false (tools/dev/bundle.ts), and the minifier then drops the dev-only code.
  return (globalThis as DevGlobals).__STRAIGHTEDGE_DEV__ === true;
}

function hmrHandle(): NonNullable<DevGlobals["__STRAIGHTEDGE_HMR__"]> {
  devGlobals.__STRAIGHTEDGE_HMR__ ??= { snapshot: snapshotStores, restored: [], ignored: [] };
  return devGlobals.__STRAIGHTEDGE_HMR__;
}

/** Called by defineStore once its state exists. No-op outside dev. */
export function registerStore(name: string, read: () => Record<string, unknown>): void {
  if (!isDev()) return;
  hmrHandle();
  if (registry.has(name)) duplicates.add(name);
  registry.set(name, { read });
}

/**
 * The initial state a store must start from: the saved one if it fits, else `initial`.
 * Called by defineStore before creating its state. No-op outside dev.
 */
export function restoredState<S extends object>(name: string, initial: S): S {
  if (!isDev()) return initial;
  const saved = devGlobals.__STRAIGHTEDGE_RESTORE__;
  if (saved === undefined || !Object.hasOwn(saved, name)) return initial;
  const value = saved[name];
  // Used once: a second store with the same name starts from its initial state.
  delete saved[name];
  const handle = hmrHandle();
  const reason = mismatch(initial, value);
  if (reason !== null) {
    handle.ignored.push(name);
    console.warn(
      `[straightedge] Reload: the saved state of store "${name}" was ignored (${reason}), the store starts ` +
        `from its initial state. This is expected after changing the store's state keys; nothing to fix.`
    );
    return initial;
  }
  handle.restored.push(name);
  return value as S;
}

function mismatch(initial: object, value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "the saved value is not an object";
  const expected = Object.keys(initial).sort();
  const actual = Object.keys(value).sort();
  const missing = expected.filter((key) => !actual.includes(key));
  const extra = actual.filter((key) => !expected.includes(key));
  if (missing.length === 0 && extra.length === 0) return null;
  const parts: string[] = [];
  if (missing.length > 0) parts.push(`new keys: ${missing.join(", ")}`);
  if (extra.length > 0) parts.push(`removed keys: ${extra.join(", ")}`);
  return `the state keys changed, ${parts.join("; ")}`;
}

/**
 * The current state of every registered store, by store name. Stores whose state is not made of JSON values,
 * and store names used twice, are left out with a console warning.
 */
export function snapshotStores(): Record<string, Record<string, unknown>> {
  const result: Record<string, Record<string, unknown>> = {};
  for (const [name, store] of registry) {
    if (duplicates.has(name)) {
      console.warn(
        `[straightedge] Reload: store "${name}" was not saved, the name is used by several stores. ` +
          `Fix: give every store a unique name.`
      );
      continue;
    }
    const state = store.read();
    const problem = firstNonJson(state, name);
    if (problem !== null) {
      console.warn(
        `[straightedge] Reload: store "${name}" was not saved, ${problem} is not a JSON value, so the store will ` +
          `start from its initial state. Fix (optional): keep only plain objects, arrays, strings, numbers, ` +
          `booleans and null in the state (e.g. a date as an ISO string).`
      );
      continue;
    }
    result[name] = state;
  }
  return result;
}

/** The path of the first value that does not survive JSON.stringify → JSON.parse unchanged, or null. */
function firstNonJson(value: unknown, path: string): string | null {
  if (value === null || typeof value === "string" || typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? null : `${path} (${String(value)})`;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = firstNonJson(value[index], `${path}[${index}]`);
      if (found !== null) return found;
    }
    return null;
  }
  if (typeof value === "object") {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      return `${path} (${(value as { constructor?: { name?: string } }).constructor?.name ?? "object"})`;
    }
    for (const [key, item] of Object.entries(value)) {
      const found = firstNonJson(item, `${path}.${key}`);
      if (found !== null) return found;
    }
    return null;
  }
  return `${path} (${typeof value})`;
}

/** Tests only: forget every registered store. */
export function resetStoreRegistry(): void {
  registry.clear();
  duplicates.clear();
  if (devGlobals.__STRAIGHTEDGE_HMR__ !== undefined) {
    devGlobals.__STRAIGHTEDGE_HMR__.restored.length = 0;
    devGlobals.__STRAIGHTEDGE_HMR__.ignored.length = 0;
  }
}
