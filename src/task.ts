// Tasks: async work, split into visible steps.
//
//   createTodo: task({
//     concurrency: "parallel",
//     onStart:   ({ state }, input) => { ... },               // synchronous, may write (optimistic)
//     run:       ({ signal }, input) => api.create(input, signal),  // async, read-only
//     onSuccess: ({ state }, saved, input) => { ... },        // synchronous, may write
//     onError:   ({ state }, error, input) => { ... },        // required
//   })
//
// Guarantees:
//   - run() cannot write to the state: it only receives reads (compile time),
//     and any write during run() is refused (runtime), then reaches onError.
//   - onError is required: a failure is always handled somewhere.
//   - The concurrency policy is required: the decision is visible on review.
//   - A cancelled run (cancel, or superseded in "restart" mode) writes nothing more,
//     even if its response arrives later.
//   - The status (idle / running / success / error) is kept up to date automatically.

import { signal } from "./signals.ts";
import type { ReadonlySignal } from "./signals.ts";
import { runAction, runOutsideAction } from "./action.ts";
import { noteEntry } from "./journal.ts";

/**
 * What to do if the task is started again while it is already running:
 *   - "parallel": runs happen at the same time (e.g. saving several items);
 *   - "restart":  the current run is cancelled and the new one replaces it (e.g. search);
 *   - "ignore":   the new call is ignored (e.g. a "Send" button clicked twice).
 */
export type Concurrency = "parallel" | "restart" | "ignore";

/** Status of a task. Read it in a component via reads: { x: store.tasks.myTask.status }. */
export type TaskStatus =
  | { readonly phase: "idle" }
  | { readonly phase: "running"; readonly running: number }
  | { readonly phase: "success" }
  | { readonly phase: "error"; readonly error: unknown };

/**
 * What run() receives: the store's read context (RC: read-only state,
 * derived values, read dependencies) and the abort signal. Never the means to write.
 */
export type RunTools<RC> = RC & {
  /** Pass it to fetch(): it fires if the task is cancelled or superseded. */
  readonly signal: AbortSignal;
};

/**
 * A task. SC = context of the synchronous steps (writable state, dependencies),
 * RC = context of run() (read-only).
 */
export interface TaskSpec<SC, RC, I, R> {
  readonly concurrency: Concurrency;
  /** Synchronous, before run(). May write: this is where optimistic updates go. */
  readonly onStart?: (context: SC, input: I) => void;
  /** The async work. Read-only: it cannot change the state. */
  readonly run: (tools: RunTools<RC>, input: I) => Promise<R>;
  /** Synchronous, when run() succeeded. May write. */
  readonly onSuccess?: (context: SC, result: R, input: I) => void;
  /** Synchronous, when run() failed. Required. May write (e.g. roll back the optimistic update). */
  readonly onError: (context: SC, error: unknown, input: I) => void;
}

const TASK: unique symbol = Symbol("straightedge.task");

/** A declared task, not yet attached to a store. */
export interface TaskDefinition<I, R> {
  readonly [TASK]: TaskSpec<unknown, object, I, R>;
}

/** The parameter of start(): none if the task has no input, otherwise exactly one. */
export type TaskArgs<I> = [I] extends [void] ? [] : [input: I];

/**
 * Any task. A TaskDefinition<I, R> is invariant in R (produced by run,
 * consumed by onSuccess): it cannot be widened to TaskDefinition<never, unknown>.
 * So we only check for the internal brand.
 */
export interface AnyTaskDefinition {
  readonly [TASK]: unknown;
}

export type InputOf<T> = T extends TaskDefinition<infer I, infer _R> ? I : never;

/** The `task` function passed to a store's task declarations, typed for that store. */
export type TaskFactory<SC, RC> = <I = void, R = void>(spec: TaskSpec<SC, RC, I, R>) => TaskDefinition<I, R>;

export function createTaskFactory<SC, RC>(): TaskFactory<SC, RC> {
  return function task<I = void, R = void>(spec: TaskSpec<SC, RC, I, R>): TaskDefinition<I, R> {
    if (spec.concurrency !== "parallel" && spec.concurrency !== "restart" && spec.concurrency !== "ignore") {
      throw new Error(
        `[straightedge] task(): concurrency must be "parallel", "restart" or "ignore", got ${JSON.stringify(spec.concurrency)}.`
      );
    }
    if (typeof spec.onError !== "function") {
      throw new Error("[straightedge] task(): onError is required. Fix: decide what to do when the task fails.");
    }
    // Cast: the definition forgets the exact type of the contexts (SC, RC), which only the store
    // knows. The store re-attaches it to the right objects in instantiateTask.
    return { [TASK]: spec as unknown as TaskSpec<unknown, object, I, R> };
  };
}

/** A task attached to its store. */
export interface TaskInstance {
  readonly status: ReadonlySignal<TaskStatus>;
  readonly concurrency: Concurrency;
  readonly start: (...args: unknown[]) => void;
  readonly cancel: () => void;
}

// --- Running-task registry (internal, read by straightedge/testing's settle()) ---
// One entry per execution that can still write to the state. A cancelled or superseded run is
// removed at once: its late answer writes nothing, so nothing needs to wait for it.

const runningExecutions = new Map<object, string>();

/** Internal: the labels of the task runs still in progress (one per run), oldest first. */
export function runningTasks(): readonly string[] {
  return [...runningExecutions.values()];
}

export function instantiateTask(
  label: string,
  definition: TaskDefinition<unknown, unknown>,
  stepContext: unknown,
  runContext: object
): TaskInstance {
  const spec = definition[TASK];
  const status = signal<TaskStatus>({ phase: "idle" }, { name: `${label}.status` });

  interface Execution {
    readonly run: number; // run number, to link its steps in the journal
    readonly startedAt: number;
    readonly controller: AbortController;
  }
  const running = new Set<Execution>();
  let nextRun = 1;

  function abortAll(): void {
    for (const execution of running) {
      execution.controller.abort();
      runningExecutions.delete(execution);
    }
    running.clear();
  }

  function runningStatus(): TaskStatus {
    return { phase: "running", running: running.size };
  }

  function finishSuccess(execution: Execution, result: unknown, input: unknown): void {
    const elapsedMs = performance.now() - execution.startedAt;
    if (execution.controller.signal.aborted) {
      noteEntry(label, { kind: "task-discarded", run: execution.run, elapsedMs });
      return; // cancelled or superseded: its result is ignored
    }
    running.delete(execution);
    runningExecutions.delete(execution);
    runAction(label, { kind: "task-success", run: execution.run, elapsedMs, result }, () => {
      spec.onSuccess?.(stepContext, result, input);
      status.set(running.size > 0 ? runningStatus() : { phase: "success" });
    });
  }

  function finishError(execution: Execution, error: unknown, input: unknown): void {
    const elapsedMs = performance.now() - execution.startedAt;
    if (execution.controller.signal.aborted) {
      noteEntry(label, { kind: "task-discarded", run: execution.run, elapsedMs });
      return;
    }
    running.delete(execution);
    runningExecutions.delete(execution);
    runAction(label, { kind: "task-error", run: execution.run, elapsedMs, error }, () => {
      spec.onError(stepContext, error, input);
      status.set(running.size > 0 ? runningStatus() : { phase: "error", error });
    });
  }

  function start(...args: unknown[]): void {
    const input = args[0];
    if (spec.concurrency === "ignore" && running.size > 0) {
      noteEntry(label, { kind: "task-ignored", args });
      return;
    }
    if (spec.concurrency === "restart") abortAll();

    const execution: Execution = { run: nextRun++, startedAt: performance.now(), controller: new AbortController() };
    const previousStatus = status.peek();
    running.add(execution);
    runningExecutions.set(execution, label);
    try {
      runAction(label, { kind: "task-start", run: execution.run, args }, () => {
        status.set(runningStatus());
        spec.onStart?.(stepContext, input);
      });
    } catch (error) {
      // onStart threw: run() never starts. Forget this run, so the task is not stuck "running", and rethrow.
      running.delete(execution);
      runningExecutions.delete(execution);
      runAction(label, { kind: "action", args: [] }, () => status.set(previousStatus));
      throw error;
    }

    let promise: Promise<unknown>;
    try {
      // Outside any action: a write in run(), even before the first await, is refused.
      promise = runOutsideAction(() => spec.run({ ...runContext, signal: execution.controller.signal }, input));
    } catch (error) {
      promise = Promise.reject(error);
    }
    promise.then(
      (result) => finishSuccess(execution, result, input),
      (error: unknown) => finishError(execution, error, input)
    );
  }

  function cancel(): void {
    if (running.size === 0) return;
    abortAll();
    runAction(label, { kind: "task-cancel" }, () => status.set({ phase: "idle" }));
  }

  return { status, concurrency: spec.concurrency, start, cancel };
}
