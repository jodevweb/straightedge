// Who may write to state, and when.
//
// One rule: writes are allowed only while an action runs synchronously
// (or a synchronous task step: onStart, onSuccess, onError).
// This file keeps track of "the running action".

import { batch, untrack } from "./signals.ts";
import { beginEntry, endEntry } from "./journal.ts";
import type { EntryMeta } from "./journal.ts";

let runningAction: string | null = null;

/**
 * Runs fn as an action: writes allowed, batched, no subscriptions.
 * If the journal is on, the call and the state changes are recorded.
 */
export function runAction<T>(label: string, meta: EntryMeta, fn: () => T): T {
  const previous = runningAction;
  runningAction = label;
  const entry = beginEntry(label, meta);
  let result: T;
  try {
    // untrack: calling an action from an effect must not subscribe the effect to what the action reads.
    result = batch(() => untrack(fn));
  } catch (exception) {
    runningAction = previous;
    endEntry(entry, exception, true);
    throw exception;
  }
  runningAction = previous;
  // Outside the try: if a journal subscriber throws, the entry is not published twice.
  endEntry(entry);
  return result;
}

/** Runs fn outside any action: every write inside it is refused. */
export function runOutsideAction<T>(fn: () => T): T {
  const previous = runningAction;
  runningAction = null;
  try {
    return fn();
  } finally {
    runningAction = previous;
  }
}

/** True while an action (or a synchronous task step) runs. */
export function isInsideAction(): boolean {
  return runningAction !== null;
}

export function assertInsideAction(label: string): void {
  if (runningAction !== null) return;
  throw new Error(
    `[straightedge] "${label}" modified outside an action. ` +
      "Fix: make this change in a store action. " +
      "For async work, use a task: write in onStart, onSuccess or onError, never in run."
  );
}
