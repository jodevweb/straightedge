// Store: the state of one part of the app, and the only steps allowed to change it.
//
//   export const todoStore = defineStore({
//     name: "todos",
//     reads: { filter: filters.exports.filter },   // dependencies, like a component
//     calls: { notify: notifications.exports.notify },
//     state: initialState,
//     derived: (state, { read }) => ({ visible: () => ... }),
//     actions: ({ state, call }) => ({ toggleTodo(id: string) { state.todos.update(...) } }),
//     tasks: ({ task }) => ({ loadTodos: task({ concurrency: "restart", run: ..., onSuccess: ..., onError: ... }) }),
//   });
//
// Guarantees (checked by TypeScript AND at runtime):
//   - Outside the store, state cannot be read directly: you only get references
//     (todoStore.state.todos), to declare in a contract (reads / calls).
//   - Only actions and synchronous task steps get write access to the state.
//   - A write outside these steps throws (e.g. in run(), or after an await).
//   - An action is batched: the display updates only once, at the end.
//   - A store sees of other stores only what it declares in reads / calls.

import { computed } from "./signals.ts";
import type { ReadonlySignal } from "./signals.ts";
import { runAction } from "./action.ts";
import { createStateCells } from "./state.ts";
import type { ReadableStateOf, WritableStateOf } from "./state.ts";
import { createTaskFactory, instantiateTask } from "./task.ts";
import type { AnyTaskDefinition, Concurrency, InputOf, TaskArgs, TaskDefinition, TaskFactory, TaskStatus } from "./task.ts";
import { READ, CALL, openContract } from "./contract.ts";
import { registerStore, restoredState } from "./hmr.ts";
import type { DevGlobals } from "./hmr.ts";
import type { StateRef, ActionRef, Reads, Calls, ReadsOf, CallsOf } from "./contract.ts";

export { READ, CALL } from "./contract.ts";
export type { StateRef, ActionRef } from "./contract.ts";
export type { WritableState, ReadableStateOf, WritableStateOf } from "./state.ts";

/** The references of a task, to declare in a contract. */
export interface TaskRefs<I> {
  readonly status: StateRef<TaskStatus>;
  readonly start: ActionRef<TaskArgs<I>>;
  readonly cancel: ActionRef<[]>;
}

// "object" rather than Record<string, unknown>: an interface (e.g. TodoState) must be accepted.
type StateShape = object;
type DerivedShape = Record<string, () => unknown>;
type ActionsShape = Record<string, (...args: never[]) => void>;
type TasksShape = Record<string, AnyTaskDefinition>;
type Empty = Record<never, never>;

export type ReadableDerivedOf<D> = { readonly [K in keyof D]: ReadonlySignal<D[K] extends () => infer R ? R : never> };

/** What actions and synchronous task steps receive: the means to write. */
export interface WriteContext<S, D, R, C> {
  readonly state: WritableStateOf<S>;
  readonly derived: ReadableDerivedOf<D>;
  /** The states of other stores declared in reads. */
  readonly read: ReadsOf<R>;
  /** The actions of other stores declared in calls. */
  readonly call: CallsOf<C>;
}

/** What derived values and run() receive: read access only. */
export interface ReadContext<S, D, R> {
  readonly state: ReadableStateOf<S>;
  readonly derived: ReadableDerivedOf<D>;
  readonly read: ReadsOf<R>;
}

export interface StoreDefinition<
  S extends StateShape,
  D extends DerivedShape,
  A extends ActionsShape,
  T extends TasksShape,
  R extends Reads,
  C extends Calls,
> {
  /** Store name, used in error messages and in the contracts report. */
  readonly name: string;
  /** States of other stores this store depends on (read). */
  readonly reads?: R;
  /** Actions of other stores this store may trigger. */
  readonly calls?: C;
  /** Initial values. Each key becomes a reactive state. */
  readonly state: S;
  /** Values computed from the state. Read-only, recomputed only when needed. */
  readonly derived?: (state: ReadableStateOf<S>, dependencies: { readonly read: ReadsOf<R> }) => D;
  /** Synchronous state changes. */
  readonly actions?: (context: WriteContext<S, D, R, C>) => A;
  /** Async work, split into steps. See src/task.ts. */
  readonly tasks?: (helpers: { readonly task: TaskFactory<WriteContext<S, D, R, C>, ReadContext<S, D, R>> }) => T;
}

export interface Store<S extends StateShape, D extends DerivedShape, A extends ActionsShape, T extends TasksShape> {
  readonly name: string;
  readonly state: { readonly [K in keyof S]: StateRef<S[K]> };
  readonly derived: { readonly [K in keyof D]: StateRef<D[K] extends () => infer R ? R : never> };
  readonly actions: { readonly [K in keyof A]: ActionRef<A[K] extends (...args: infer P) => void ? P : never> };
  readonly tasks: { readonly [K in keyof T]: TaskRefs<InputOf<T[K]>> };
  /** Description for the contracts report. */
  readonly description: StoreDescription;
}

/** Description of a store for the contracts report. */
export interface StoreDescription {
  readonly name: string;
  readonly state: readonly string[];
  readonly derived: readonly string[];
  readonly actions: readonly string[];
  readonly tasks: readonly { readonly name: string; readonly concurrency: Concurrency }[];
  /** Dependencies: states read and actions called in other stores. */
  readonly reads: readonly string[];
  readonly calls: readonly string[];
}

export function defineStore<
  S extends StateShape,
  D extends DerivedShape = Empty,
  A extends ActionsShape = Empty,
  T extends TasksShape = Empty,
  R extends Reads = Empty,
  C extends Calls = Empty,
>(definition: StoreDefinition<S, D, A, T, R, C>): Store<S, D, A, T> {
  const { name } = definition;
  const dependencies = openContract(`store ${name}`, definition.reads ?? {}, definition.calls ?? {});

  // 1. State: a readable version (for everyone) and a writable one (for actions).
  // In dev only (see src/hmr.ts), a reload after a code change starts from the saved state, if it fits.
  // The test is written out here (not in a helper) so that the production build, which replaces
  // globalThis.__STRAIGHTEDGE_DEV__ with false, removes src/hmr.ts from the bundle (a local const would not do).
  const { readable, writable } = createStateCells(
    `${name}.state`,
    (globalThis as DevGlobals).__STRAIGHTEDGE_DEV__ === true ? restoredState(name, definition.state) : definition.state,
    "only actions, and a task's onStart, onSuccess and onError steps, can write."
  );

  if ((globalThis as DevGlobals).__STRAIGHTEDGE_DEV__ === true) {
    registerStore(name, () => {
      const values: Record<string, unknown> = {};
      for (const [key, read] of Object.entries(readable)) values[key] = read.peek();
      return values;
    });
  }

  // 2. Derived values.
  const derivedFns: DerivedShape =
    definition.derived?.(readable as ReadableStateOf<S>, { read: dependencies.read as ReadsOf<R> }) ?? {};
  const derivedSignals: Record<string, ReadonlySignal<unknown>> = {};
  for (const [key, fn] of Object.entries(derivedFns)) {
    derivedSignals[key] = computed(fn, { name: `${name}.derived.${key}` });
  }

  // The two contexts: write (actions, task steps) and read (run).
  // Casts: the objects are built key by key, which TypeScript cannot follow.
  const writeContext = {
    state: writable,
    derived: derivedSignals,
    read: dependencies.read,
    call: dependencies.call,
  } as unknown as WriteContext<S, D, R, C>;
  const readContext = { state: readable, derived: derivedSignals, read: dependencies.read };

  // 3. Actions.
  const actionFns: ActionsShape = definition.actions?.(writeContext) ?? {};
  const actionRefs: Record<string, ActionRef<unknown[]>> = {};
  for (const [key, fn] of Object.entries(actionFns)) {
    const label = `${name}.actions.${key}`;
    const run = fn as (...args: unknown[]) => void;
    actionRefs[key] = actionRef(label, (...args) => {
      runAction(label, { kind: "action", args }, () => run(...args));
    });
  }

  // 4. Tasks.
  const taskDefinitions: TasksShape =
    definition.tasks?.({ task: createTaskFactory<WriteContext<S, D, R, C>, ReadContext<S, D, R>>() }) ?? {};
  const taskRefs: Record<string, TaskRefs<unknown>> = {};
  const taskDescriptions: { name: string; concurrency: Concurrency }[] = [];
  for (const [key, taskDefinition] of Object.entries(taskDefinitions)) {
    const label = `${name}.tasks.${key}`;
    const instance = instantiateTask(label, taskDefinition as TaskDefinition<unknown, unknown>, writeContext, readContext);
    taskRefs[key] = {
      status: { kind: "task-status", label: `${label}.status`, [READ]: instance.status },
      // start() is not wrapped in runAction: only its synchronous steps write.
      start: actionRef(`${label}.start`, instance.start) as ActionRef<TaskArgs<unknown>>,
      cancel: actionRef(`${label}.cancel`, instance.cancel),
    };
    taskDescriptions.push({ name: key, concurrency: instance.concurrency });
  }

  // 5. Public (opaque) references.
  const stateRefs: Record<string, StateRef<unknown>> = {};
  for (const [key, read] of Object.entries(readable)) {
    stateRefs[key] = { kind: "state", label: read.name, [READ]: read };
  }
  const derivedRefs: Record<string, StateRef<unknown>> = {};
  for (const [key, read] of Object.entries(derivedSignals)) {
    derivedRefs[key] = { kind: "derived", label: read.name, [READ]: read };
  }

  const store = {
    name,
    state: stateRefs,
    derived: derivedRefs,
    actions: actionRefs,
    tasks: taskRefs,
    description: {
      name,
      state: Object.keys(stateRefs),
      derived: Object.keys(derivedRefs),
      actions: Object.keys(actionRefs),
      tasks: taskDescriptions,
      reads: dependencies.readLabels,
      calls: dependencies.callLabels,
    },
  };
  // Same reason: the objects above are built key by key from the definition.
  return store as unknown as Store<S, D, A, T>;
}

function actionRef<Args extends unknown[]>(label: string, fn: (...args: Args) => void): ActionRef<Args> {
  // An action never returns a value: no write access can leak.
  return { kind: "action", label, [CALL]: (...args: Args) => void fn(...args) };
}
