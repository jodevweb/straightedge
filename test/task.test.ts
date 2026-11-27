import { test } from "node:test";
import assert from "node:assert/strict";
import { defineStore } from "../src/store.ts";
import { READ, CALL } from "../src/store.ts";
import type { ActionRef, StateRef } from "../src/store.ts";
import type { TaskStatus } from "../src/task.ts";

// Test helpers: read and call references without going through a component.
const read = <T>(ref: StateRef<T>): T => ref[READ].peek();
const call = <A extends unknown[]>(ref: ActionRef<A>, ...args: A): void => ref[CALL](...args);
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// A promise resolved or rejected by hand, when the test chooses.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("a task goes through running then success, and onSuccess writes the state", async () => {
  const server = deferred<string[]>();
  const store = defineStore({
    name: "s",
    state: { items: [] as readonly string[] },
    tasks: ({ task }) => ({
      load: task({
        concurrency: "restart",
        run: () => server.promise,
        onSuccess: ({ state }, items) => state.items.set(items),
        onError: () => {},
      }),
    }),
  });

  assert.deepEqual(read(store.tasks.load.status), { phase: "idle" });
  call(store.tasks.load.start);
  assert.deepEqual(read(store.tasks.load.status), { phase: "running", running: 1 });
  server.resolve(["a", "b"]);
  await flush();
  assert.deepEqual(read(store.tasks.load.status), { phase: "success" });
  assert.deepEqual(read(store.state.items), ["a", "b"]);
});

test("optimistic update in onStart, rolled back in onError", async () => {
  const server = deferred<void>();
  const store = defineStore({
    name: "s",
    state: { items: ["a"] as readonly string[], error: null as string | null },
    tasks: ({ task }) => ({
      add: task({
        concurrency: "parallel",
        onStart: ({ state }, item: string) => state.items.update((items) => [...items, item]),
        run: () => server.promise,
        onError: ({ state }, error, item) => {
          state.items.update((items) => items.filter((x) => x !== item));
          state.error.set(error instanceof Error ? error.message : "unknown");
        },
      }),
    }),
  });

  call(store.tasks.add.start, "b");
  assert.deepEqual(read(store.state.items), ["a", "b"]); // visible right away
  server.reject(new Error("rejected"));
  await flush();
  assert.deepEqual(read(store.state.items), ["a"]);
  assert.equal(read(store.state.error), "rejected");
  const status = read(store.tasks.add.status) as Extract<TaskStatus, { phase: "error" }>;
  assert.equal(status.phase, "error");
  assert.equal((status.error as Error).message, "rejected");
});

test('"restart" cancels the previous run: its late response is ignored', async () => {
  const responses = [deferred<string>(), deferred<string>()];
  const signals: AbortSignal[] = [];
  let calls = 0;
  const store = defineStore({
    name: "s",
    state: { result: "" },
    tasks: ({ task }) => ({
      search: task({
        concurrency: "restart",
        run: ({ signal }, query: string) => {
          signals.push(signal);
          void query;
          return responses[calls++]!.promise;
        },
        onSuccess: ({ state }, result) => state.result.set(result),
        onError: () => {},
      }),
    }),
  });

  call(store.tasks.search.start, "ca");
  call(store.tasks.search.start, "cat");
  assert.equal(signals[0]!.aborted, true); // the first one was told to stop
  assert.equal(signals[1]!.aborted, false);

  responses[1]!.resolve("results for cat");
  await flush();
  responses[0]!.resolve("results for ca (late)");
  await flush();
  assert.equal(read(store.state.result), "results for cat");
});

test('"ignore" does not start a second run while the first is running', async () => {
  const server = deferred<void>();
  let runs = 0;
  const store = defineStore({
    name: "s",
    state: {},
    tasks: ({ task }) => ({
      submit: task({
        concurrency: "ignore",
        run: () => {
          runs += 1;
          return server.promise;
        },
        onError: () => {},
      }),
    }),
  });

  call(store.tasks.submit.start);
  call(store.tasks.submit.start); // double click
  assert.equal(runs, 1);
  server.resolve();
  await flush();
  call(store.tasks.submit.start);
  assert.equal(runs, 2);
});

test('"parallel" counts the runs in progress', async () => {
  const first = deferred<void>();
  const second = deferred<void>();
  const queue = [first, second];
  const store = defineStore({
    name: "s",
    state: {},
    tasks: ({ task }) => ({
      save: task({ concurrency: "parallel", run: () => queue.shift()!.promise, onError: () => {} }),
    }),
  });

  call(store.tasks.save.start);
  call(store.tasks.save.start);
  assert.deepEqual(read(store.tasks.save.status), { phase: "running", running: 2 });
  first.resolve();
  await flush();
  assert.deepEqual(read(store.tasks.save.status), { phase: "running", running: 1 });
  second.resolve();
  await flush();
  assert.deepEqual(read(store.tasks.save.status), { phase: "success" });
});

test("cancel stops the task, goes back to idle, and the response writes nothing", async () => {
  const server = deferred<number>();
  let seenSignal: AbortSignal | undefined;
  const store = defineStore({
    name: "s",
    state: { value: 0 },
    tasks: ({ task }) => ({
      load: task({
        concurrency: "restart",
        run: ({ signal }) => {
          seenSignal = signal;
          return server.promise;
        },
        onSuccess: ({ state }, value) => state.value.set(value),
        onError: () => {},
      }),
    }),
  });

  call(store.tasks.load.start);
  call(store.tasks.load.cancel);
  assert.equal(seenSignal!.aborted, true);
  assert.deepEqual(read(store.tasks.load.status), { phase: "idle" });
  server.resolve(42);
  await flush();
  assert.equal(read(store.state.value), 0);
});

test("writing in run() is refused, and the error reaches onError", async () => {
  let received: unknown;
  const store = defineStore({
    name: "s",
    state: { value: 0 },
    actions: () => ({}),
    tasks: ({ task }) => ({
      sneaky: task({
        concurrency: "restart",
        run: async ({ state }) => {
          // run() only receives reads: we force the type to simulate untyped code.
          (state.value as unknown as { set(v: number): void }).set(1);
        },
        onError: (_context, error) => {
          received = error;
        },
      }),
    }),
  });

  call(store.tasks.sneaky.start);
  await flush();
  assert.match(String(received), /"s\.state\.value" is read-only here.*onStart, onSuccess and onError/);
  assert.equal(read(store.state.value), 0);
});

test("a late write from a kept synchronous step is refused", async () => {
  let writeLater: (() => void) | undefined;
  const store = defineStore({
    name: "s",
    state: { value: 0 },
    tasks: ({ task }) => ({
      leak: task({
        concurrency: "restart",
        onStart: ({ state }) => {
          writeLater = () => state.value.set(1);
        },
        run: async () => {},
        onError: () => {},
      }),
    }),
  });

  call(store.tasks.leak.start);
  await flush();
  assert.throws(() => writeLater!(), /modified outside an action/);
});

test("a task without onError or without concurrency is refused at runtime", () => {
  assert.throws(
    () =>
      defineStore({
        name: "s",
        state: {},
        // @ts-expect-error -- missing onError
        tasks: ({ task }) => ({ bad: task({ concurrency: "restart", run: async () => {} }) }),
      }),
    /onError is required/
  );
  assert.throws(
    () =>
      defineStore({
        name: "s",
        state: {},
        // @ts-expect-error -- invalid concurrency
        tasks: ({ task }) => ({ bad: task({ concurrency: "queue", run: async () => {}, onError: () => {} }) }),
      }),
    /concurrency must be/
  );
});

test("the store description lists the tasks and their policy", () => {
  const store = defineStore({
    name: "s",
    state: {},
    tasks: ({ task }) => ({
      load: task({ concurrency: "restart", run: async () => {}, onError: () => {} }),
      save: task({ concurrency: "parallel", run: async () => {}, onError: () => {} }),
    }),
  });
  assert.deepEqual(store.description.tasks, [
    { name: "load", concurrency: "restart" },
    { name: "save", concurrency: "parallel" },
  ]);
});

test("a throwing onStart does not leave the task stuck running", () => {
  let runs = 0;
  const store = defineStore({
    name: "task-onstart-throws",
    state: { n: 0 },
    tasks: ({ task }) => ({
      save: task({
        concurrency: "ignore",
        onStart: () => {
          throw new Error("bad input");
        },
        run: async () => {
          runs += 1;
        },
        onError: () => {},
      }),
    }),
  });
  assert.throws(() => call(store.tasks.save.start), /bad input/);
  assert.deepEqual(read(store.tasks.save.status), { phase: "idle" });
  assert.equal(runs, 0);
  // "ignore" would refuse a new run if the failed one were still counted.
  assert.throws(() => call(store.tasks.save.start), /bad input/);
});
