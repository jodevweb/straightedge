import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { defineStore, CALL } from "../src/store.ts";
import type { ActionRef } from "../src/store.ts";
import { journal, describeChange, GROUP_WINDOW_MS } from "../src/journal.ts";
import type { JournalEntry } from "../src/journal.ts";

const call = <A extends unknown[]>(ref: ActionRef<A>, ...args: A): void => ref[CALL](...args);
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const entries = (): readonly JournalEntry[] => journal.entries.peek();
const lines = (): string[] => entries().flatMap((entry) => journal.format(entry));

beforeEach(() => {
  journal.enable();
  journal.clear();
});
afterEach(() => journal.disable());

interface Todo {
  readonly id: string;
  readonly title: string;
  readonly done: boolean;
}

function makeStore() {
  return defineStore({
    name: "todos",
    state: {
      todos: [
        { id: "a", title: "Bread", done: false },
        { id: "b", title: "Milk", done: true },
      ] as readonly Todo[],
      draft: "",
    },
    actions: ({ state }) => ({
      toggle(id: string) {
        state.todos.update((todos) => todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
      },
      typeTwice() {
        state.draft.set("a");
        state.draft.set("ab");
      },
      noChange() {
        state.draft.set(state.draft.get());
      },
      explode() {
        state.draft.set("before the error");
        throw new Error("boom");
      },
    }),
  });
}

test("disabled: no entries", () => {
  journal.disable();
  const store = makeStore();
  call(store.actions.toggle, "a");
  assert.equal(entries().length, 0);
});

test("an action records its arguments and the per-item difference", () => {
  const store = makeStore();
  call(store.actions.toggle, "a");
  assert.deepEqual(lines(), ['#' + entries()[0]!.id + ' todos.actions.toggle("a")', "    todos.state.todos: ~ a { done: false → true }"]);
});

test("several writes to the same state in one action merge", () => {
  const store = makeStore();
  call(store.actions.typeTwice);
  const [entry] = entries();
  assert.deepEqual(entry!.changes, [{ state: "todos.state.draft", before: "", after: "ab" }]);
});

test("a write with no effect produces no change", () => {
  const store = makeStore();
  call(store.actions.noChange);
  assert.deepEqual(entries()[0]!.changes, []);
});

test("an exception is recorded, then rethrown", () => {
  const store = makeStore();
  assert.throws(() => call(store.actions.explode), /boom/);
  const text = lines().join("\n");
  assert.match(text, /todos\.state\.draft: "" → "before the error"/);
  assert.match(text, /⚠ exception: Error\("boom"\)/);
});

test("a task records start and success, linked by their run number", async () => {
  const store = defineStore({
    name: "s",
    state: { items: [] as readonly string[] },
    tasks: ({ task }) => ({
      load: task({
        concurrency: "restart",
        run: async () => ["x", "y"],
        onSuccess: ({ state }, items) => state.items.set(items),
        onError: () => {},
      }),
    }),
  });
  call(store.tasks.load.start);
  await flush();
  const [start, success] = entries();
  assert.equal(start!.kind, "task-start");
  assert.equal(success!.kind, "task-success");
  assert.equal(start!.run, success!.run);
  assert.deepEqual(success!.result, ["x", "y"]);
  assert.match(journal.format(success!)[0]!, /s\.tasks\.load \[run 1\] ✔ success after \d+ ms/);
  assert.equal(journal.format(success!)[1], "    s.state.items: [empty] → [2 items]");
});

test("restart: the result of the superseded run is recorded as discarded", async () => {
  let resolveFirst!: (value: string) => void;
  let calls = 0;
  const store = defineStore({
    name: "s",
    state: { result: "" },
    tasks: ({ task }) => ({
      search: task({
        concurrency: "restart",
        run: () => {
          calls += 1;
          return calls === 1 ? new Promise<string>((resolve) => (resolveFirst = resolve)) : Promise.resolve("new");
        },
        onSuccess: ({ state }, result) => state.result.set(result),
        onError: () => {},
      }),
    }),
  });
  call(store.tasks.search.start);
  call(store.tasks.search.start);
  await flush();
  resolveFirst("old");
  await flush();
  const kinds = entries().map((entry) => `${entry.kind}#${entry.run}`);
  assert.deepEqual(kinds, ["task-start#1", "task-start#2", "task-success#2", "task-discarded#1"]);
});

test("ignore: the extra call is recorded", () => {
  const store = defineStore({
    name: "s",
    state: {},
    tasks: ({ task }) => ({
      submit: task({ concurrency: "ignore", run: () => new Promise<void>(() => {}), onError: () => {} }),
    }),
  });
  call(store.tasks.submit.start);
  call(store.tasks.submit.start);
  assert.match(lines().join("\n"), /s\.tasks\.submit · call ignored \(already running, concurrency "ignore"\)/);
});

test("a failure records the error", async () => {
  const store = defineStore({
    name: "s",
    state: {},
    tasks: ({ task }) => ({
      save: task({
        concurrency: "parallel",
        run: async () => {
          throw new Error("rejected");
        },
        onError: () => {},
      }),
    }),
  });
  call(store.tasks.save.start);
  await flush();
  assert.match(lines().join("\n"), /✖ failure after \d+ ms: Error\("rejected"\)/);
});

test("the journal keeps at most `max` entries", () => {
  journal.enable({ max: 3 });
  const store = makeStore();
  for (let i = 0; i < 5; i++) call(store.actions.toggle, "a");
  assert.equal(entries().length, 3);
  journal.enable(); // restore the default size
});

test("the journal is reactive: an effect can display it", async () => {
  const { effect } = await import("../src/signals.ts");
  const store = makeStore();
  const counts: number[] = [];
  const dispose = effect(() => {
    counts.push(journal.entries.get().length);
  });
  call(store.actions.toggle, "a");
  call(store.actions.toggle, "b");
  dispose();
  assert.deepEqual(counts, [0, 1, 2]);
});

test("describeChange: additions, removals and changes in a list with ids", () => {
  const before = [
    { id: 1, title: "a" },
    { id: 2, title: "b" },
  ];
  const after = [{ id: 1, title: "A" }, { id: 3, title: "c" }];
  assert.equal(describeChange(before, after), '+ { id: 3, title: "c" }; ~ 1 { title: "a" → "A" }; − 2');
  assert.equal(describeChange("x", "y"), '"x" → "y"');
  assert.equal(describeChange([1, 2], [1, 2, 3]), "[2 items] → [3 items]");
});

test("describeChange: UUIDs are shortened and large additions summarized", () => {
  const uuid = "4453b6d8-f674-4af9-abf2-e82dd589a405";
  assert.equal(describeChange([], [{ id: uuid, title: "Bread" }]), '+ { id: "4453b6d8…", title: "Bread" }');
  const many = ["a", "b", "c"].map((id) => ({ id }));
  assert.equal(describeChange([], many), "+ 3 items (a, b, c)");
});

test("a nested call is placed after its parent and marked ↳", () => {
  const notifications = defineStore({
    name: "notif",
    state: { messages: [] as readonly string[] },
    actions: ({ state }) => ({
      notify(text: string) {
        state.messages.update((m) => [...m, text]);
      },
    }),
  });
  const items = defineStore({
    name: "items",
    calls: { notify: notifications.actions.notify },
    state: { count: 0 },
    actions: ({ state, call }) => ({
      add() {
        state.count.update((n) => n + 1);
        call.notify("added");
      },
    }),
  });
  call(items.actions.add);
  const [outer, inner] = entries();
  assert.equal(outer!.label, "items.actions.add");
  assert.equal(inner!.label, "notif.actions.notify");
  assert.equal(inner!.parent, outer!.id);
  assert.match(journal.format(inner!)[0]!, /^↳ #\d+ notif\.actions\.notify\("added"\)$/);
  // Each entry keeps only its own changes.
  assert.deepEqual(outer!.changes.map((c) => c.state), ["items.state.count"]);
  assert.deepEqual(inner!.changes.map((c) => c.state), ["notif.state.messages"]);
});

// --- Grouping repeated calls ---------------------------------------------------------

function makeForm() {
  return defineStore({
    name: "form",
    state: { text: "", other: 0, items: [] as readonly { readonly id: string }[] },
    actions: ({ state }) => ({
      type(text: string) {
        state.text.set(text);
      },
      bump() {
        state.other.update((n) => n + 1);
      },
      add(id: string) {
        state.items.update((items) => [...items, { id }]);
      },
      fail(text: string) {
        state.text.set(text);
        throw new Error("no");
      },
    }),
  });
}

test("typing forms a single entry: start, end, number of calls", () => {
  const form = makeForm();
  for (const text of ["M", "Mi", "Mil", "Milk"]) call(form.actions.type, text);
  assert.equal(entries().length, 1);
  const [entry] = entries();
  assert.equal(entry?.repeated, 4);
  assert.deepEqual(entry?.args, ["Milk"]);
  assert.match(lines()[0] ?? "", /^#\d+ form\.actions\.type\("Milk"\) ×4 in \d+\.\d s$/);
  assert.equal(lines()[1], '    form.state.text: "" → "Milk"');
});

test("a list is never grouped: every addition stays visible", () => {
  const form = makeForm();
  call(form.actions.add, "a");
  call(form.actions.add, "b");
  assert.equal(entries().length, 2);
});

test("another call between two keystrokes breaks the group", () => {
  const form = makeForm();
  call(form.actions.type, "a");
  call(form.actions.bump);
  call(form.actions.type, "ab");
  assert.deepEqual(
    entries().map((entry) => entry.label),
    ["form.actions.type", "form.actions.bump", "form.actions.type"]
  );
});

test("beyond GROUP_WINDOW_MS between two calls, a new entry starts", () => {
  const form = makeForm();
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    call(form.actions.type, "a");
    now += GROUP_WINDOW_MS + 1;
    call(form.actions.type, "ab");
  } finally {
    Date.now = realNow;
  }
  assert.equal(entries().length, 2);
});

test("an action that throws is never grouped", () => {
  const form = makeForm();
  call(form.actions.type, "a");
  assert.throws(() => call(form.actions.fail, "ab"));
  assert.equal(entries().length, 2);
});

test("returning to the initial value is stated clearly", () => {
  const form = makeForm();
  call(form.actions.type, "a");
  call(form.actions.type, "");
  assert.equal(entries().length, 1);
  assert.equal(lines()[1], '    form.state.text: "" (no net change)');
});

test("the console prints a group only once it is over", () => {
  const printed: string[] = [];
  const realLog = console.log;
  console.log = (text: string) => void printed.push(text);
  try {
    journal.enable({ console: true });
    const form = makeForm();
    call(form.actions.type, "a");
    call(form.actions.type, "ab");
    assert.equal(printed.length, 0); // the group can still grow
    call(form.actions.bump); // another event ends it
    assert.equal(printed.length, 1);
    assert.match(printed[0] ?? "", /type\("ab"\) ×2/);
    journal.disable(); // flushes the last one
    assert.equal(printed.length, 2);
    assert.match(printed[1] ?? "", /bump\(\)/);
  } finally {
    console.log = realLog;
  }
});
