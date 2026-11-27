// Type tests: every line marked @ts-expect-error MUST be rejected by the compiler.
// If one of them ever compiles, `npm run typecheck` fails: a guarantee is broken.
// This file is never executed.

import { defineStore, defineStyles, component, el, each, match, createRouter } from "../src/index.ts";
import type { ReadonlySignal } from "../src/index.ts";

interface Item {
  readonly id: number;
  readonly label: string;
}

const store = defineStore({
  name: "demo",
  state: { items: [] as readonly Item[], query: "" },
  derived: (state) => ({ count: () => state.items.get().length }),
  actions: ({ state }) => ({
    setQuery(query: string) {
      state.query.set(query);
    },
    add(item: Item) {
      state.items.update((items) => [...items, item]);
    },
  }),
});

// --- 1. A store's state can be neither read nor changed outside a contract -----

// @ts-expect-error -- a reference has no get(): go through a component's contract
store.state.query.get();
// @ts-expect-error -- nor set()
store.state.query.set("x");
// @ts-expect-error -- an action cannot be called directly either
store.actions.setQuery("x");
// @ts-expect-error -- state that does not exist
store.state.missing;

// --- 2. Inside actions, state types are enforced --------------------------------

defineStore({
  name: "typed",
  state: { count: 0 },
  actions: ({ state }) => ({
    wrong() {
      // @ts-expect-error -- count is a number
      state.count.set("two");
    },
  }),
});

defineStore({
  name: "derivedReadOnly",
  state: { count: 0 },
  derived: (state) => ({
    wrong: () => {
      // @ts-expect-error -- a derived value receives the state read-only
      state.count.set(1);
      return 0;
    },
  }),
  actions: () => ({}),
});

// --- 3. A view sees only its contract, read-only --------------------------------

component({
  name: "ReadOnlyView",
  reads: { query: store.state.query, count: store.derived.count },
  calls: { setQuery: store.actions.setQuery },
  view: ({ read, call }) => {
    const query: string = read.query.get();
    const count: number = read.count.get();
    call.setQuery(query + count);

    // @ts-expect-error -- the view cannot write to the state
    read.query.set("x");
    // @ts-expect-error -- items is not declared in reads
    read.items.get();
    // @ts-expect-error -- add is not declared in calls
    call.add({ id: 1, label: "x" });
    // @ts-expect-error -- wrong argument type
    call.setQuery(42);
    // @ts-expect-error -- missing argument
    call.setQuery();

    return el("span");
  },
});

// --- 4. A component's props are checked ------------------------------------------

const Row = component({
  name: "Row",
  view: (_context, { item }: { item: ReadonlySignal<Item> }) => el("li", {}, () => item.get().label),
});

each(() => [] as readonly Item[], { key: (item) => item.id, render: (item) => Row({ item }) });
// @ts-expect-error -- missing required prop
Row();
// @ts-expect-error -- unknown prop
Row({ item: undefined as unknown as ReadonlySignal<Item>, extra: true });

const NoProps = component({ name: "NoProps", view: () => el("div") });
NoProps(); // no props: calling without an argument is accepted

// --- 5. el() rejects React habits and unknown attributes -------------------------

// @ts-expect-error -- events go in on: { click }
el("button", { onClick: () => {} });
// @ts-expect-error -- class, not className
el("div", { className: "x" });
// @ts-expect-error -- free-form attribute: put it in attrs
el("div", { "aria-label": "x" });
// @ts-expect-error -- value does not exist on a <div>
el("div", { value: "x" });
// @ts-expect-error -- unknown event
el("button", { on: { clik: () => {} } });

el("input", {
  value: "ok",
  attrs: { "aria-label": "ok" },
  on: {
    input: (event) => {
      const value: string = event.currentTarget.value; // currentTarget is an HTMLInputElement
      void value;
    },
  },
});

// @ts-expect-error -- a child function can only return text (for elements: when/each)
el("div", {}, () => el("span"));

// --- 6. each() requires an element and a typed key -------------------------------

// @ts-expect-error -- render must return an Element, not text
each(() => [] as readonly Item[], { key: (item) => item.id, render: () => "text" });
// @ts-expect-error -- the key must be a string or a number
each(() => [] as readonly Item[], { key: (item) => item, render: () => el("li") });

// --- 7. Async tasks ----------------------------------------------------------------

const remote = defineStore({
  name: "remote",
  state: { items: [] as readonly Item[], saving: false },
  tasks: ({ task }) => ({
    load: task({
      concurrency: "restart",
      run: async ({ signal, state }) => {
        void signal;
        const current: readonly Item[] = state.items.get(); // reading is allowed
        // @ts-expect-error -- run() cannot write to the state
        state.items.set([]);
        return current;
      },
      onSuccess: ({ state }, items) => {
        state.items.set(items); // items is typed readonly Item[], inferred from run()
        // @ts-expect-error -- the result is not a string
        const wrong: string = items;
        void wrong;
      },
      onError: () => {},
    }),
    save: task({
      concurrency: "parallel",
      onStart: ({ state }, item: Item) => {
        state.saving.set(true);
        void item;
      },
      run: async (_tools, item) => item.id,
      onSuccess: (_context, id) => {
        const n: number = id;
        void n;
      },
      onError: (_context, error, item) => {
        const e: unknown = error; // an error is always "unknown": it must be checked
        const label: string = item.label;
        void e;
        void label;
      },
    }),
  }),
});

component({
  name: "TaskView",
  reads: { loadStatus: remote.tasks.load.status },
  calls: { load: remote.tasks.load.start, save: remote.tasks.save.start, cancel: remote.tasks.load.cancel },
  view: ({ read, call }) => {
    const status = read.loadStatus.get();
    if (status.phase === "error") void status.error; // the error exists only in the "error" phase
    // @ts-expect-error -- no error outside the "error" phase
    void status.error;
    call.load();
    call.cancel();
    call.save({ id: 1, label: "x" });
    // @ts-expect-error -- load takes no input
    call.load("x");
    // @ts-expect-error -- save requires an Item
    call.save();
    // @ts-expect-error -- wrong input type
    call.save({ id: "1" });
    return el("span");
  },
});

// @ts-expect-error -- a task's status cannot be read outside a contract
remote.tasks.load.status.get();

// --- 8. Dependencies between stores --------------------------------------------------

const source = defineStore({
  name: "source",
  state: { flag: false, secret: "x" },
  actions: ({ state }) => ({
    setFlag(flag: boolean) {
      state.flag.set(flag);
    },
  }),
});

defineStore({
  name: "consumer",
  reads: { flag: source.state.flag },
  calls: { setFlag: source.actions.setFlag },
  state: { count: 0 },
  derived: (state, { read }) => ({
    label: () => `${state.count.get()} ${read.flag.get()}`,
    // @ts-expect-error -- secret is not declared in reads
    wrong: () => read.secret.get(),
  }),
  actions: ({ read, call }) => ({
    sync() {
      const flag: boolean = read.flag.get();
      call.setFlag(!flag);
      // @ts-expect-error -- a read dependency cannot be changed
      read.flag.set(true);
      // @ts-expect-error -- wrong argument type
      call.setFlag("yes");
    },
  }),
  tasks: ({ task }) => ({
    load: task({
      concurrency: "restart",
      run: async ({ read }) => read.flag.get(),
      onSuccess: ({ call }, flag) => call.setFlag(flag),
      onError: () => {},
    }),
    noCallInRun: task({
      concurrency: "restart",
      run: async (tools) => {
        // @ts-expect-error -- run() cannot trigger anything: no call
        tools.call.setFlag(true);
      },
      onError: () => {},
    }),
  }),
});

// --- 9. Styles ----------------------------------------------------------------------

const typed = defineStyles("types-check", {
  box: { display: "flex", "&:hover": { color: "red" }, "@media (max-width: 600px)": { display: "block" } },
  // @ts-expect-error -- typo in a CSS property
  typo: { colr: "red" },
  // @ts-expect-error -- values are explicit strings, not numbers
  numeric: { padding: 8 },
});

el("div", { class: typed.box });
el("div", { class: () => [typed.box, false && typed.box] });
// @ts-expect-error -- a free-form string is not a declared class
el("div", { class: "box" });
// @ts-expect-error -- classes go through `class`, never through attrs
el("div", { attrs: { class: "box" } });
// @ts-expect-error -- no inline style: it goes through defineStyles
el("div", { attrs: { style: "color: red" } });
// @ts-expect-error -- a class that does not exist in the scope
el("div", { class: typed.missing });

// --- 10. Component local state --------------------------------------------------------

component({
  name: "LocalTypes",
  local: { editing: false, draft: "" },
  actions: ({ local }) => ({
    start(title: string) {
      local.editing.set(true);
      local.draft.set(title);
    },
    stop() {
      // @ts-expect-error -- wrong value type for local state
      local.draft.set(42);
      // @ts-expect-error -- a local state key that does not exist
      local.missing.set(1);
    },
  }),
  view: ({ local, call }) => {
    const editing: boolean = local.editing.get();
    const draft: string = local.draft.get();
    local.editing.set(!editing);
    local.draft.update((text) => text.trim());
    call.start(draft);
    call.stop();
    // @ts-expect-error -- wrong value type, written from the view
    local.editing.set("yes");
    // @ts-expect-error -- wrong argument for a component action
    call.start(1);
    // @ts-expect-error -- undeclared component action
    call.reset();
    // @ts-expect-error -- a component action returns nothing usable
    const returned: string = call.stop();
    void returned;
    return el("p");
  },
});

component({
  name: "NoLocal",
  view: ({ local }) => {
    // @ts-expect-error -- without a declaration, there is no local state
    local.editing.get();
    return el("p");
  },
});

// --- 11. Router and match ---------------------------------------------------------------

const typedRouter = createRouter({ name: "typesRouter", routes: { list: "/", task: "/tasks/:id" } });
typedRouter.href({ name: "list" });
typedRouter.href({ name: "task", params: { id: "1" } });
// @ts-expect-error -- a route that does not exist
typedRouter.href({ name: "settings" });
// @ts-expect-error -- a route with parameters needs them
typedRouter.href({ name: "task" });
// @ts-expect-error -- a parameter that the pattern does not declare
typedRouter.href({ name: "task", params: { id: "1", extra: "2" } });

component({
  name: "RouteTypes",
  reads: { route: typedRouter.state.route },
  calls: { go: typedRouter.actions.go },
  view: ({ read, call }) => {
    call.go({ name: "task", params: { id: "2" } });
    // @ts-expect-error -- parameters are strings
    call.go({ name: "task", params: { id: 2 } });
    return el(
      "div",
      {},
      match(() => read.route.get(), "name", {
        list: () => el("p"),
        task: (route) => el("p", {}, route.params.id),
        notFound: (route) => el("p", {}, route.params.path),
      }),
      // @ts-expect-error -- every case must be handled: notFound is missing
      match(() => read.route.get(), "name", {
        list: () => el("p"),
        task: () => el("p"),
      }),
      match(() => read.route.get(), "name", {
        list: () => el("p"),
        // @ts-expect-error -- the task route has no "missing" parameter
        task: (route) => el("p", {}, route.params.missing),
        notFound: () => el("p"),
      })
    );
  },
});
