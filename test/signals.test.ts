import { test } from "node:test";
import assert from "node:assert/strict";
import { signal, computed, effect, batch, untrack, createScope, onCleanup } from "../src/signals.ts";

test("a signal can be read and changed", () => {
  const count = signal(1);
  assert.equal(count.get(), 1);
  count.set(2);
  assert.equal(count.get(), 2);
  count.update((n) => n + 1);
  assert.equal(count.get(), 3);
});

test("an effect reruns when a signal it read changes", () => {
  const count = signal(0);
  const seen: unknown[] = [];
  effect(() => {
    seen.push(count.get());
  });
  count.set(1);
  count.set(2);
  assert.deepEqual(seen, [0, 1, 2]);
});

test("writing the same value reruns nothing", () => {
  const count = signal(5);
  let runs = 0;
  effect(() => {
    count.get();
    runs += 1;
  });
  count.set(5);
  assert.equal(runs, 1);
});

test("a computed is lazy and cached", () => {
  const a = signal(2);
  let calls = 0;
  const double = computed(() => {
    calls += 1;
    return a.get() * 2;
  });
  assert.equal(calls, 0);
  assert.equal(double.get(), 4);
  assert.equal(double.get(), 4);
  assert.equal(calls, 1);
  a.set(3);
  assert.equal(double.get(), 6);
  assert.equal(calls, 2);
});

test("diamond: the effect runs only once and never sees an inconsistent state", () => {
  const a = signal(1);
  const b = computed(() => a.get() + 1);
  const c = computed(() => a.get() * 10);
  const seen: unknown[] = [];
  effect(() => {
    seen.push([b.get(), c.get()]);
  });
  a.set(2);
  assert.deepEqual(seen, [
    [2, 10],
    [3, 20],
  ]);
});

test("batch groups changes", () => {
  const first = signal("Ada");
  const last = signal("Lovelace");
  const seen: unknown[] = [];
  effect(() => {
    seen.push(`${first.get()} ${last.get()}`);
  });
  batch(() => {
    first.set("Grace");
    last.set("Hopper");
  });
  assert.deepEqual(seen, ["Ada Lovelace", "Grace Hopper"]);
});

test("dependencies follow the branches actually read", () => {
  const useX = signal(true);
  const x = signal("x");
  const y = signal("y");
  let runs = 0;
  effect(() => {
    runs += 1;
    if (useX.get()) x.get();
    else y.get();
  });
  useX.set(false);
  assert.equal(runs, 2);
  x.set("x2"); // x is no longer read: no rerun
  assert.equal(runs, 2);
  y.set("y2");
  assert.equal(runs, 3);
});

test("cleanup is called before a rerun and on disposal", () => {
  const count = signal(0);
  const log: string[] = [];
  const dispose = effect(() => {
    const n = count.get();
    log.push(`run ${n}`);
    return () => log.push(`cleanup ${n}`);
  });
  count.set(1);
  dispose();
  count.set(2); // effect disposed: nothing more
  assert.deepEqual(log, ["run 0", "cleanup 0", "run 1", "cleanup 1"]);
});

test("untrack reads without creating a dependency", () => {
  const tracked = signal(0);
  const ignored = signal(0);
  let runs = 0;
  effect(() => {
    tracked.get();
    untrack(() => ignored.get());
    runs += 1;
  });
  ignored.set(1);
  assert.equal(runs, 1);
  tracked.set(1);
  assert.equal(runs, 2);
});

test("an infinite loop gives an error that explains the fix", () => {
  const count = signal(0);
  assert.throws(
    () => effect(() => count.set(count.get() + 1)),
    /Infinite loop.*untrack/
  );
});

test("a computed that keeps the same value does not rerun downstream", () => {
  const count = signal(1);
  const isPositive = computed(() => count.get() > 0);
  let runs = 0;
  effect(() => {
    isPositive.get();
    runs += 1;
  });
  count.set(2);
  count.set(3);
  assert.equal(runs, 1);
  count.set(-1);
  assert.equal(runs, 2);
});

test("a computed read later stays up to date", () => {
  const a = signal(1);
  const b = computed(() => a.get() + 1);
  const c = computed(() => b.get() * 2);
  assert.equal(c.get(), 4);
  a.set(5);
  assert.equal(c.get(), 12);
});

test("disposing a scope disposes its effects and calls onCleanup", () => {
  const count = signal(0);
  const log: string[] = [];
  const { dispose } = createScope(() => {
    effect(() => {
    log.push(`run ${count.get()}`);
  });
    onCleanup(() => log.push("cleanup"));
  });
  count.set(1);
  dispose();
  count.set(2);
  assert.deepEqual(log, ["run 0", "run 1", "cleanup"]);
});

test("an inner effect is disposed each time its parent reruns", () => {
  const outer = signal(0);
  const inner = signal(0);
  let innerRuns = 0;
  effect(() => {
    outer.get();
    effect(() => {
      inner.get();
      innerRuns += 1;
    });
  });
  outer.set(1); // the old inner effect dies, a new one is born
  innerRuns = 0;
  inner.set(1);
  assert.equal(innerRuns, 1); // only one inner effect alive
});
