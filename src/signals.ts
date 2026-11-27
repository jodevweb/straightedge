// Straightedge's reactivity engine.
//
// Three building blocks:
//   - signal   : a value you read and change.
//   - computed : a value derived from other values, recomputed only when needed.
//   - effect   : code that reruns when the values it read change.
//
// Principle: while a computed or an effect runs, every signal read is recorded.
// So we know exactly who depends on what, with no hand-written dependency array.
//
// Two-phase propagation:
//   1. When a signal changes, its direct observers become DIRTY ("must rerun"),
//      those further away become CHECK ("may need to rerun"). Nothing runs yet.
//   2. Before rerunning a CHECK effect, we walk up its sources: if no computed
//      actually changed value, the effect is skipped.

// --- Public types ------------------------------------------------------------

/** A reactive value you can only read. */
export interface ReadonlySignal<T> {
  readonly name: string;
  /** Reads the value and subscribes the running computed / effect. */
  get(): T;
  /** Reads the value without subscribing. */
  peek(): T;
}

/** A reactive value you can read and change. */
export interface Signal<T> extends ReadonlySignal<T> {
  set(nextValue: T): void;
  update(fn: (current: T) => T): void;
}

/** What an effect may return: nothing, or a cleanup function. */
export type EffectResult = void | (() => void);

export interface Named {
  readonly name?: string;
}

// --- Internal types ----------------------------------------------------------

const CLEAN = 0;
const CHECK = 1;
const DIRTY = 2;
type NodeState = typeof CLEAN | typeof CHECK | typeof DIRTY;

interface ReactiveNode {
  readonly kind: "signal" | "computed" | "effect";
  readonly name: string;
  state: NodeState;
  readonly observers: Set<ReactiveNode>;
  readonly sources: Set<ReactiveNode>;
  recompute(): void;
}

interface Scope {
  disposers: Array<() => void>;
  disposed: boolean;
  /** The scope this one was created in: errors climb this chain to the nearest handler. */
  readonly parent: Scope | null;
  /** Set by catchErrors(): receives errors thrown by reactive updates inside this scope. */
  readonly onError: ((error: unknown) => void) | null;
}

const MAX_FLUSH_ROUNDS = 100;

let currentObserver: ReactiveNode | null = null;
let currentScope: Scope | null = null;
let batchDepth = 0;
let isFlushing = false;
const queuedEffects = new Set<ReactiveNode>();
const disposedEffects = new WeakSet<ReactiveNode>();

// --- Dependency tracking -----------------------------------------------------

function track(source: ReactiveNode): void {
  if (currentObserver === null) return;
  source.observers.add(currentObserver);
  currentObserver.sources.add(source);
}

function untrackAll(node: ReactiveNode): void {
  for (const source of node.sources) source.observers.delete(node);
  node.sources.clear();
}

function runTracked<T>(node: ReactiveNode, fn: () => T): T {
  untrackAll(node); // dependencies may change from one run to the next
  const previous = currentObserver;
  currentObserver = node;
  try {
    return fn();
  } finally {
    currentObserver = previous;
  }
}

function markObservers(source: ReactiveNode, state: NodeState): void {
  for (const observer of source.observers) {
    if (observer.state >= state) continue;
    const wasClean = observer.state === CLEAN;
    observer.state = state;
    if (observer.kind === "effect") queuedEffects.add(observer);
    else if (wasClean) markObservers(observer, CHECK);
  }
}

// Separate function: TypeScript cannot know that updateIfNeeded(source)
// changes node.state, and would reject a direct comparison inside the loop.
function isDirty(node: ReactiveNode): boolean {
  return node.state === DIRTY;
}

function updateIfNeeded(node: ReactiveNode): void {
  if (node.state === CHECK) {
    for (const source of node.sources) {
      if (source.kind !== "computed") continue;
      updateIfNeeded(source); // may turn node DIRTY
      if (isDirty(node)) break;
    }
  }
  if (node.state === DIRTY) {
    node.state = CLEAN; // before running: a write during the run must be able to re-mark it
    node.recompute();
  } else {
    node.state = CLEAN;
  }
}

function flush(): void {
  // An effect that changes a signal does not restart flush: the running loop
  // picks up the new effects on its next round.
  if (batchDepth > 0 || isFlushing) return;
  isFlushing = true;
  try {
    let rounds = 0;
    while (queuedEffects.size > 0) {
      rounds += 1;
      if (rounds > MAX_FLUSH_ROUNDS) {
        queuedEffects.clear();
        throw new Error(
          "[straightedge] Infinite loop: an effect changes a signal it reads itself " +
            `(more than ${MAX_FLUSH_ROUNDS} rounds). ` +
            "Fix: read that signal with untrack(), or move the change out of the effect."
        );
      }
      const effects = [...queuedEffects];
      queuedEffects.clear();
      for (const node of effects) {
        if (!disposedEffects.has(node)) updateIfNeeded(node);
      }
    }
  } finally {
    isFlushing = false;
  }
}

// --- Scopes (cleanup) --------------------------------------------------------
//
// A scope collects the cleanups of everything created while it runs
// (effects, computed, onCleanup). Disposing it disposes all its contents.
// DOM rendering creates one scope per mounted component, per when branch, per each row.

function newScope(parent: Scope | null, onError: ((error: unknown) => void) | null = null): Scope {
  return { disposers: [], disposed: false, parent, onError };
}

/**
 * Hands an error to the nearest error handler above `scope` (see catchErrors in dom.ts).
 * Returns false when there is none: the caller then rethrows.
 */
function routeError(scope: Scope | null, error: unknown): boolean {
  for (let current = scope; current !== null; current = current.parent) {
    if (current.onError !== null && !current.disposed) {
      current.onError(error);
      return true;
    }
  }
  return false;
}

function disposeScope(scope: Scope): void {
  if (scope.disposed) return;
  scope.disposed = true;
  const disposers = scope.disposers.reverse();
  scope.disposers = [];
  for (const dispose of disposers) dispose();
}

function runInScope<T>(scope: Scope, fn: () => T): T {
  const previous = currentScope;
  currentScope = scope;
  try {
    return fn();
  } finally {
    currentScope = previous;
  }
}

function registerCleanup(fn: () => void): void {
  if (currentScope !== null) currentScope.disposers.push(fn);
}

export interface ScopeOptions {
  /**
   * Receives errors thrown later by reactive updates inside this scope (an effect rerun, a branch swap).
   * Errors thrown while fn itself runs are not routed: they propagate to the caller as usual.
   */
  readonly onError?: (error: unknown) => void;
}

/**
 * Runs fn in a new scope. Its disposal is independent (call dispose), but it remembers the scope it was
 * created in, so that errors can climb to the nearest handler.
 */
export function createScope<T>(
  fn: (dispose: () => void) => T,
  options: ScopeOptions = {}
): { result: T; dispose: () => void } {
  const scope = newScope(currentScope, options.onError ?? null);
  const dispose = (): void => disposeScope(scope);
  const result = runInScope(scope, () => fn(dispose));
  return { result, dispose };
}

/** True when inside a scope (mounted component, branch, list row). */
export function hasScope(): boolean {
  return currentScope !== null;
}

/**
 * Registers code to run when the current scope is disposed
 * (component unmounted, when branch hidden, each row removed).
 */
export function onCleanup(fn: () => void): void {
  if (currentScope === null) {
    throw new Error(
      "[straightedge] onCleanup() called outside any scope: nothing will ever trigger it. " +
        "Fix: call it inside a component mounted with mount(), or inside createScope()."
    );
  }
  currentScope.disposers.push(fn);
}

// --- signal ------------------------------------------------------------------

export function signal<T>(initialValue: T, { name = "signal" }: Named = {}): Signal<T> {
  let value = initialValue;
  const node: ReactiveNode = {
    kind: "signal",
    name,
    state: CLEAN,
    observers: new Set(),
    sources: new Set(),
    recompute() {},
  };

  return {
    name,
    get() {
      track(node);
      return value;
    },
    peek() {
      return value;
    },
    set(nextValue) {
      if (Object.is(nextValue, value)) return;
      value = nextValue;
      markObservers(node, DIRTY);
      flush();
    },
    update(fn) {
      this.set(fn(value));
    },
  };
}

// --- computed ----------------------------------------------------------------

export function computed<T>(fn: () => T, { name = "computed" }: Named = {}): ReadonlySignal<T> {
  let value: T | undefined;
  let hasValue = false;
  const node: ReactiveNode = {
    kind: "computed",
    name,
    state: DIRTY, // lazy: nothing is computed before the first read
    observers: new Set(),
    sources: new Set(),
    recompute() {
      const nextValue = runTracked(node, fn);
      if (hasValue && Object.is(nextValue, value)) return; // same value: stop here
      value = nextValue;
      hasValue = true;
      // Only observers waiting for a check become DIRTY.
      // A CLEAN observer is the one currently reading us: leave it alone.
      for (const observer of node.observers) {
        if (observer.state === CHECK) observer.state = DIRTY;
      }
    },
  };
  registerCleanup(() => untrackAll(node));

  function read(): T {
    updateIfNeeded(node);
    return value as T; // hasValue is always true after updateIfNeeded
  }

  return {
    name,
    get() {
      track(node);
      return read();
    },
    peek() {
      return untrack(read);
    },
  };
}

// --- effect ------------------------------------------------------------------

/**
 * Runs fn right away, then again whenever something it read changes.
 * fn may return a cleanup function, called before each rerun and on disposal.
 * Everything fn creates (inner effects, onCleanup) is disposed before each rerun.
 * Returns the function that disposes the effect.
 */
export function effect(fn: () => EffectResult, { name = "effect" }: Named = {}): () => void {
  let cleanup: EffectResult;
  let childScope: Scope | null = null;
  const owner = currentScope; // where the effect was created: its errors go to the nearest handler from here

  const node: ReactiveNode = {
    kind: "effect",
    name,
    state: CLEAN,
    observers: new Set(),
    sources: new Set(),
    recompute() {
      if (childScope !== null) disposeScope(childScope);
      if (typeof cleanup === "function") cleanup();
      const scope = newScope(owner);
      childScope = scope;
      try {
        cleanup = runInScope(scope, () => runTracked(node, fn));
      } catch (error) {
        // On the first run, the error simply propagates to whoever is rendering (catchErrors catches it there).
        // Later runs happen during flush, far from any caller: hand the error to the nearest handler.
        cleanup = undefined;
        if (!(isFlushing && routeError(owner, error))) throw error;
      }
    },
  };

  function dispose(): void {
    if (disposedEffects.has(node)) return;
    disposedEffects.add(node);
    untrackAll(node);
    queuedEffects.delete(node);
    if (childScope !== null) disposeScope(childScope);
    if (typeof cleanup === "function") cleanup();
  }

  registerCleanup(dispose);
  node.recompute();
  return dispose;
}

// --- utilities ---------------------------------------------------------------

/** Groups several changes: effects run only once, at the end. */
export function batch<T>(fn: () => T): T {
  batchDepth += 1;
  try {
    return fn();
  } finally {
    batchDepth -= 1;
    flush();
  }
}

/** True inside a reactive function (computed, effect, reactive binding): its reads are being recorded. */
export function isTracking(): boolean {
  return currentObserver !== null;
}

/** Runs fn without recording dependencies. */
export function untrack<T>(fn: () => T): T {
  const previous = currentObserver;
  currentObserver = null;
  try {
    return fn();
  } finally {
    currentObserver = previous;
  }
}
