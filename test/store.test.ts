import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { defineStore } from "../src/store.ts";
import { component } from "../src/component.ts";
import { effect } from "../src/signals.ts";
import { el, mount } from "../src/dom.ts";
import { READ, CALL } from "../src/store.ts";

const window = new Window();
Object.assign(globalThis, {
  document: window.document,
  Node: window.Node,
  Element: window.Element,
  DocumentFragment: window.DocumentFragment,
});

function makeCounterStore() {
  return defineStore({
    name: "counter",
    state: { count: 0, step: 1 },
    derived: (state) => ({ double: () => state.count.get() * 2 }),
    actions: ({ state }) => ({
      increment() {
        state.count.update((n) => n + state.step.get());
      },
      setStep(step: number) {
        state.step.set(step);
      },
      incrementTwiceThenStop() {
        state.count.update((n) => n + 1);
        state.count.update((n) => n + 1);
      },
      leakWriter() {
        // Deliberately bad practice: keep write access for later.
        return () => state.count.set(99);
      },
    }),
  });
}

test("an action changes the state, the view sees it", () => {
  const store = makeCounterStore();
  const Counter = component({
    name: "Counter",
    reads: { count: store.state.count, double: store.derived.double },
    calls: { increment: store.actions.increment },
    view: ({ read, call }) =>
      el("button", { on: { click: () => call.increment() } }, () => `${read.count.get()} / ${read.double.get()}`),
  });

  document.body.innerHTML = '<div id="app"></div>';
  const root = document.getElementById("app") as HTMLElement;
  mount(root, Counter);
  root.querySelector("button")!.click();
  root.querySelector("button")!.click();
  assert.equal(root.textContent, "2 / 4");
});

test("an action is batched: the display updates only once", () => {
  const store = makeCounterStore();
  const seen: number[] = [];
  effect(() => {
    seen.push(store.state.count[READ].get());
  });
  const Probe = component({
    name: "Probe",
    calls: { twice: store.actions.incrementTwiceThenStop },
    view: ({ call }) => {
      call.twice();
      return el("span");
    },
  });
  Probe();
  assert.deepEqual(seen, [0, 2]);
});

test("an action never returns a value: no write access leaks", () => {
  const store = makeCounterStore();
  let leaked: (() => void) | undefined;
  const Probe = component({
    name: "Probe",
    calls: { leak: store.actions.leakWriter },
    view: ({ call }) => {
      // leakWriter returns a write function. The type of call.leak says "void";
      // we force the type to check that nothing comes out at runtime either.
      leaked = (call.leak as unknown as () => (() => void) | undefined)();
      return el("span");
    },
  });
  Probe();
  assert.equal(leaked, undefined);
});

test("a write after an await (outside an action) is refused", async () => {
  let writeLater: (() => void) | undefined;
  const store = defineStore({
    name: "async",
    state: { status: "idle" },
    actions: ({ state }) => ({
      start() {
        writeLater = () => state.status.set("done");
      },
    }),
  });
  const Probe = component({
    name: "Probe",
    calls: { start: store.actions.start },
    view: ({ call }) => {
      call.start();
      return el("span");
    },
  });
  Probe();
  await Promise.resolve();
  assert.throws(() => writeLater!(), /"async\.state\.status" modified outside an action.*use a task/);
});

test("a component's contract lists what it reads and what it calls", () => {
  const store = makeCounterStore();
  const Counter = component({
    name: "Counter",
    reads: { count: store.state.count, double: store.derived.double },
    calls: { increment: store.actions.increment },
    view: () => el("span"),
  });
  assert.deepEqual(Counter.contract, {
    name: "Counter",
    reads: ["counter.state.count", "counter.derived.double"],
    calls: ["counter.actions.increment"],
    local: { state: [], actions: [] },
  });
});

test("the view receives only what its contract declares", () => {
  const store = makeCounterStore();
  let seen: string[] = [];
  const Partial = component({
    name: "Partial",
    reads: { count: store.state.count },
    view: (context) => {
      seen = [...Object.keys(context.read), ...Object.keys(context.call)];
      return el("span");
    },
  });
  Partial();
  assert.deepEqual(seen, ["count"]);
});

test("a malformed contract gives the fix", () => {
  assert.throws(
    // @ts-expect-error -- a raw signal is not a store reference
    () => component({ name: "Bad", reads: { x: { get: () => 1 } }, view: () => el("span") }),
    /Bad: reads\.x is not a store state.*myStore\.state\.x/
  );
});

test("a store reads and calls another store through its declared dependencies", async () => {
  const filters = defineStore({
    name: "filters",
    state: { onlyOpen: false },
    actions: ({ state }) => ({
      toggle() {
        state.onlyOpen.update((v) => !v);
      },
    }),
  });
  const notifications = defineStore({
    name: "notifications",
    state: { messages: [] as readonly string[] },
    actions: ({ state }) => ({
      notify(text: string) {
        state.messages.update((m) => [...m, text]);
      },
    }),
  });
  const items = defineStore({
    name: "items",
    reads: { onlyOpen: filters.state.onlyOpen },
    calls: { notify: notifications.actions.notify },
    state: { list: [{ id: 1, open: true }, { id: 2, open: false }] as readonly { id: number; open: boolean }[] },
    derived: (state, { read }) => ({
      visible: () => state.list.get().filter((item) => !read.onlyOpen.get() || item.open).length,
    }),
    actions: ({ state, call }) => ({
      close(id: number) {
        state.list.update((list) => list.map((item) => (item.id === id ? { ...item, open: false } : item)));
        call.notify(`item ${id} closed`);
      },
    }),
  });

  assert.deepEqual(items.description.reads, ["filters.state.onlyOpen"]);
  assert.deepEqual(items.description.calls, ["notifications.actions.notify"]);

  const visible = items.derived.visible[READ];
  assert.equal(visible.get(), 2);
  filters.actions.toggle[CALL]();
  assert.equal(visible.get(), 1); // the derived value follows the other store's state

  items.actions.close[CALL](1);
  assert.deepEqual(notifications.state.messages[READ].peek(), ["item 1 closed"]);
});
