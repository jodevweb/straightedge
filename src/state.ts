// State cells shared by stores and component local state.
// Each key of the initial state becomes two views of the same signal:
//   - a read-only view (for views, derived values, run());
//   - a writable view, which writes only inside an action and records every change in the journal.

import { signal } from "./signals.ts";
import type { ReadonlySignal } from "./signals.ts";
import { assertInsideAction } from "./action.ts";
import { recordChange } from "./journal.ts";

/** A writable signal, available only in actions (and in synchronous task steps). */
export interface WritableState<T> {
  get(): T;
  set(nextValue: T): void;
  update(fn: (current: T) => T): void;
}

export type ReadableStateOf<S> = { readonly [K in keyof S]: ReadonlySignal<S[K]> };
export type WritableStateOf<S> = { readonly [K in keyof S]: WritableState<S[K]> };

export interface StateCells {
  readonly readable: Record<string, ReadonlySignal<unknown>>;
  readonly writable: Record<string, WritableState<unknown>>;
}

/**
 * prefix: start of the names (e.g. "todos.state", "TodoItem#3.local").
 * whoCanWrite: the end of the error message when writing through a read-only view.
 */
export function createStateCells(prefix: string, initial: object, whoCanWrite: string): StateCells {
  const readable: Record<string, ReadonlySignal<unknown>> = {};
  const writable: Record<string, WritableState<unknown>> = {};
  for (const [key, initialValue] of Object.entries(initial)) {
    const label = `${prefix}.${key}`;
    const inner = signal<unknown>(initialValue, { name: label });
    readable[key] = readOnlyView(label, inner, whoCanWrite);
    writable[key] = {
      get: () => inner.get(),
      set: (nextValue) => {
        assertInsideAction(label);
        const before = inner.peek();
        inner.set(nextValue);
        recordChange(label, before, nextValue);
      },
      update: (fn) => {
        assertInsideAction(label);
        const before = inner.peek();
        inner.update(fn);
        recordChange(label, before, inner.peek());
      },
    };
  }
  return { readable, writable };
}

/**
 * Read-only view of a state.
 * TypeScript shows no set() on it; at runtime set() and update() still exist, hidden,
 * so untyped code gets a clear error instead of "set is not a function".
 */
function readOnlyView<T>(label: string, inner: ReadonlySignal<T>, whoCanWrite: string): ReadonlySignal<T> {
  const view: ReadonlySignal<T> = { name: label, get: () => inner.get(), peek: () => inner.peek() };
  const refuse = (): never => {
    throw new Error(`[straightedge] "${label}" is read-only here. Fix: ${whoCanWrite}`);
  };
  Object.defineProperties(view, { set: { value: refuse }, update: { value: refuse } });
  return view;
}
