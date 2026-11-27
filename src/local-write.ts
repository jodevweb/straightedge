// Internal: how state owned by one view instance is written (component local state, forms).
//
//   writeLocal({ state: "TodoItem#3.local.draft", action: "TodoItem#3.local.draft.set", args: ["Milk"], fix }, () => cell.set("Milk"));
//
// Two rules, shared so that they cannot drift apart:
//   - refused inside a reactive function (a computed, an effect, a binding): the write would loop;
//   - inside an action (e.g. a component action): part of that action; otherwise an action of its own,
//     so every change still shows up in the journal under a readable name.

import { isTracking } from "./signals.ts";
import { isInsideAction, runAction } from "./action.ts";

export interface LocalWrite {
  /** What is written, for the error message (e.g. "TodoItem#3.local.draft"). */
  readonly state: string;
  /** The journal label when the write is an action of its own (e.g. "TodoItem#3.local.draft.set"). */
  readonly action: string;
  readonly args: readonly unknown[];
  /** The end of the refusal message: where this write belongs instead. */
  readonly fix: string;
}

export function writeLocal(write: LocalWrite, apply: () => void): void {
  if (isTracking()) {
    throw new Error(`[straightedge] "${write.state}" changed inside a reactive function. Fix: ${write.fix}`);
  }
  if (isInsideAction()) apply();
  else runAction(write.action, { kind: "action", args: write.args }, apply);
}
