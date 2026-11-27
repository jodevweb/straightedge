// Component: a view with an explicit contract.
//
//   export const TodoItem = component({
//     name: "TodoItem",
//     reads: { filter: todoStore.state.filter },
//     calls: { rename: todoStore.tasks.renameTodo.start },
//     local: { editing: false, draft: "" },
//     actions: ({ local }) => ({
//       startEditing(title: string) { local.editing.set(true); local.draft.set(title); },
//     }),
//     view: ({ read, call, local }, props: { todo: ReadonlySignal<Todo> }) => el("li", ...),
//   });
//
// The contract (reads + calls) is everything the view gets from stores. It can read
// or change nothing else: store references are opaque and open only through
// this contract. To review a component, read its contract first, and you know what
// it can do.
//
// Local state (local) belongs to one instance:
//   - it is declared at the top of the component, with its initial values;
//   - the view reads it (local.editing.get()) and changes it (local.editing.set(true)), typically
//     in an event handler; changing it inside a reactive function is refused (it would loop);
//   - each instance has its own (TodoItem#3), which goes away with it;
//   - every change shows up in the journal (TodoItem#3.local.editing.set(true)).
// actions (optional) name a change that touches several values at once: call.startEditing(title).
// They see only the local state. Whatever must outlive the component, or be seen by another one,
// belongs in a store.

import { untrack } from "./signals.ts";
import { openContract } from "./contract.ts";
import type { Reads, Calls, ReadsOf, CallsOf } from "./contract.ts";
import { runAction } from "./action.ts";
import { writeLocal } from "./local-write.ts";
import { createStateCells } from "./state.ts";

type Empty = Record<never, never>;
type ActionsShape = Record<string, (...args: never[]) => void>;

/** One value of a component's local state. */
export interface LocalCell<T> {
  /** Reads the value; inside a reactive function, also subscribes to it. */
  get(): T;
  /** Reads the value without subscribing. */
  peek(): T;
  set(nextValue: T): void;
  update(fn: (current: T) => T): void;
}

export type LocalStateOf<L> = { readonly [K in keyof L]: LocalCell<L[K]> };

/** How the view calls a component action: same arguments, no return value. */
export type ActionCallsOf<A> = {
  readonly [K in keyof A]: (...args: A[K] extends (...args: infer P) => void ? P : never) => void;
};

/** What the view gets: the declared reads and calls, its local state, and nothing else. */
export interface ViewContext<R extends Reads, C extends Calls, L = Empty, A = Empty> {
  readonly read: ReadsOf<R>;
  /** Store actions declared in calls, plus the component's own actions. */
  readonly call: CallsOf<C> & ActionCallsOf<A>;
  readonly local: LocalStateOf<L>;
}

export interface ComponentSpec<R extends Reads, C extends Calls, P, N extends Node, L extends object, A extends ActionsShape> {
  /** Component name, used in errors, the journal and the contracts report. */
  readonly name: string;
  /** Store states and derived values the view may read. */
  readonly reads?: R;
  /** Store actions the view may trigger. */
  readonly calls?: C;
  /** State owned by each instance, with its initial values (e.g. { editing: false }). */
  readonly local?: L;
  /** Named changes to the local state, for when several values change together. Called through call.*. */
  readonly actions?: (context: { readonly local: LocalStateOf<L> }) => A;
  /** Builds the DOM. Called only once per instance. */
  readonly view: (context: ViewContext<R, C, L, A>, props: P) => N;
}

/** A component's contract, readable without opening its code. */
export interface Contract {
  readonly name: string;
  readonly reads: readonly string[];
  readonly calls: readonly string[];
  readonly local: { readonly state: readonly string[]; readonly actions: readonly string[] };
}

export type Component<P, N extends Node> = ((...args: Empty extends P ? [props?: P] : [props: P]) => N) & {
  readonly contract: Contract;
};

type AnyActions = (context: { readonly local: Record<string, LocalCell<unknown>> }) => Record<string, unknown>;

export function component<
  R extends Reads = Empty,
  C extends Calls = Empty,
  P = Empty,
  N extends Node = Node,
  L extends object = Empty,
  A extends ActionsShape = Empty,
>(spec: ComponentSpec<R, C, P, N, L, A>): Component<P, N> {
  const opened = openContract(spec.name, spec.reads ?? {}, spec.calls ?? {});
  const initial: object = spec.local ?? {};
  // Cast: at run time, local state and actions are handled key by key, without their precise types.
  const actions = spec.actions as AnyActions | undefined;

  // The action names, for the contract and the name check: the factory is called once on throwaway
  // state. It only returns functions (nothing runs here).
  const actionNames =
    actions === undefined ? [] : Object.keys(actions({ local: openLocal(`${spec.name}#contract`, initial) }));
  for (const name of actionNames) {
    if (name in opened.call) {
      throw new Error(
        `[straightedge] ${spec.name}: "${name}" is both in calls and in actions. ` +
          "Fix: rename one of them, so that call." + name + " has a single meaning."
      );
    }
  }

  const contract: Contract = {
    name: spec.name,
    reads: opened.readLabels,
    calls: opened.callLabels,
    local: { state: Object.keys(initial), actions: actionNames },
  };

  let instances = 0;
  const render = (props?: P): N =>
    // untrack: a component runs only once, even when called from an effect.
    untrack(() => {
      instances += 1;
      const instance = `${spec.name}#${instances}`;
      const local = openLocal(instance, initial);
      const call: Record<string, unknown> = { ...opened.call };
      if (actions !== undefined) {
        for (const [key, fn] of Object.entries(actions({ local }))) {
          const label = `${instance}.actions.${key}`;
          const run = fn as (...args: unknown[]) => void;
          call[key] = (...args: unknown[]) => {
            runAction(label, { kind: "action", args }, () => run(...args));
          };
        }
      }
      // The only type cast in this file: the keys of read/call/local are exactly those
      // of the declaration (built key by key), which TypeScript cannot follow.
      const context = { read: opened.read, call, local } as unknown as ViewContext<R, C, L, A>;
      return spec.view(context, props as P);
    });
  return Object.assign(render, { contract }) as Component<P, N>;
}

const LOCAL_FIX =
  "change local state in an event handler (on: { click: ... }) or a component action, " +
  "never in a function that computes what is displayed.";

/** Creates an instance's local state: one cell per key, journaled, refused inside reactive functions. */
function openLocal(instance: string, initial: object): Record<string, LocalCell<unknown>> {
  const prefix = `${instance}.local`;
  const { readable, writable } = createStateCells(prefix, initial, "change local state with local.<name>.set().");
  const cells: Record<string, LocalCell<unknown>> = {};
  for (const [key, cell] of Object.entries(writable)) {
    const label = `${prefix}.${key}`;
    const read = readable[key];
    if (read === undefined) continue;
    // Inside a component action: part of that action. Otherwise: an action of its own, in the journal.
    const write = (nextValue: unknown): void =>
      writeLocal({ state: label, action: `${label}.set`, args: [nextValue], fix: LOCAL_FIX }, () => cell.set(nextValue));
    cells[key] = {
      get: () => read.get(),
      peek: () => read.peek(),
      set: write,
      update: (fn) => write(fn(read.peek())),
    };
  }
  return cells;
}
