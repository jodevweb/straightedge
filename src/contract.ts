// References and contracts: the shared vocabulary of stores, components and features.
//
// A reference (StateRef, ActionRef) is opaque: it names a state or an action,
// but can neither read nor call it. Only a contract (reads / calls) opens it.

import type { ReadonlySignal } from "./signals.ts";

/** Internal keys: invisible and unreachable from application code. */
export const READ: unique symbol = Symbol("straightedge.read");
export const CALL: unique symbol = Symbol("straightedge.call");

/** Reference to a state, a derived value or a task status. Declare it in `reads`. */
export interface StateRef<T> {
  readonly kind: "state" | "derived" | "task-status";
  /** Full name, e.g. "todos.state.filter". */
  readonly label: string;
  readonly [READ]: ReadonlySignal<T>;
}

/** Reference to an action (or to starting a task). Declare it in `calls`. */
export interface ActionRef<Args extends unknown[]> {
  readonly kind: "action";
  /** Full name, e.g. "todos.actions.toggleTodo". */
  readonly label: string;
  readonly [CALL]: (...args: Args) => void;
}

export type Reads = Record<string, StateRef<unknown>>;
export type Calls = Record<string, ActionRef<never>>;

type ValueOf<R> = R extends StateRef<infer T> ? T : never;
type ArgsOf<C> = C extends ActionRef<infer Args> ? Args : never;

/** The reads opened by a contract. */
export type ReadsOf<R> = { readonly [K in keyof R]: ReadonlySignal<ValueOf<R[K]>> };
/** The actions opened by a contract. */
export type CallsOf<C> = { readonly [K in keyof C]: (...args: ArgsOf<C[K]>) => void };

export interface OpenedContract {
  readonly read: Record<string, ReadonlySignal<unknown>>;
  readonly call: Record<string, (...args: never) => void>;
  readonly readLabels: readonly string[];
  readonly callLabels: readonly string[];
}

export function isStateRef(value: unknown): value is StateRef<unknown> {
  const kind = (value as { kind?: unknown } | null)?.kind;
  return kind === "state" || kind === "derived" || kind === "task-status";
}

export function isActionRef(value: unknown): value is ActionRef<never> {
  return (value as { kind?: unknown } | null)?.kind === "action";
}

/** Checks and opens a contract. `owner` is used in error messages (e.g. "TodoItem", "store todos"). */
export function openContract(owner: string, reads: Reads, calls: Calls): OpenedContract {
  const read: Record<string, ReadonlySignal<unknown>> = {};
  for (const [key, ref] of Object.entries(reads)) {
    if (!isStateRef(ref)) {
      throw new Error(
        `[straightedge] ${owner}: reads.${key} is not a store state. ` +
          "Fix: use myStore.state.x, myStore.derived.x or myStore.tasks.x.status " +
          "(or an export of a feature you depend on)."
      );
    }
    read[key] = ref[READ];
  }
  const call: Record<string, (...args: never) => void> = {};
  for (const [key, ref] of Object.entries(calls)) {
    if (!isActionRef(ref)) {
      throw new Error(
        `[straightedge] ${owner}: calls.${key} is not a store action. ` +
          "Fix: use myStore.actions.x or myStore.tasks.x.start (or an export of a feature you depend on)."
      );
    }
    call[key] = ref[CALL];
  }
  return {
    read,
    call,
    readLabels: Object.values(reads).map((ref) => ref.label),
    callLabels: Object.values(calls).map((ref) => ref.label),
  };
}
