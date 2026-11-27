import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { component } from "../src/component.ts";
import { defineStore } from "../src/store.ts";
import { el, mount } from "../src/dom.ts";
import { computed } from "../src/signals.ts";
import { journal } from "../src/journal.ts";

const window = new Window();
Object.assign(globalThis, {
  document: window.document,
  Node: window.Node,
  Element: window.Element,
  DocumentFragment: window.DocumentFragment,
});

let root: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  root = document.getElementById("app") as HTMLElement;
});

const Toggle = component({
  name: "Toggle",
  local: { open: false },
  view: ({ local }, { label }: { label: string }) =>
    el(
      "button",
      { on: { click: () => local.open.update((open) => !open) } },
      label,
      " ",
      () => (local.open.get() ? "open" : "closed")
    ),
});

test("local state is read and changed directly from the view", () => {
  mount(root, () => Toggle({ label: "A" }));
  const button = root.querySelector("button")!;
  assert.equal(button.textContent, "A closed");
  button.click();
  assert.equal(button.textContent, "A open");
});

test("each instance has its own local state", () => {
  mount(root, () => el("div", {}, Toggle({ label: "A" }), Toggle({ label: "B" })));
  const [a, b] = [...root.querySelectorAll("button")];
  a!.click();
  assert.equal(a!.textContent, "A open");
  assert.equal(b!.textContent, "B closed");
});

test("a component action is batched: one render for several writes", () => {
  let renders = 0;
  const Counter = component({
    name: "Counter",
    local: { a: 0, b: 0 },
    actions: ({ local }) => ({
      both() {
        local.a.set(1);
        local.b.set(1);
      },
    }),
    view: ({ call, local }) =>
      el("p", { on: { click: () => call.both() } }, () => {
        renders += 1;
        return `${local.a.get()}-${local.b.get()}`;
      }),
  });
  mount(root, () => Counter());
  root.querySelector("p")!.click();
  assert.equal(root.querySelector("p")!.textContent, "1-1");
  assert.equal(renders, 2); // the initial render, then only one after the action
});

test("changing local state inside a reactive function is refused", () => {
  const Loop = component({
    name: "Loop",
    local: { count: 0 },
    view: ({ local }) =>
      el("p", {}, () => {
        local.count.set(local.count.get() + 1);
        return "never";
      }),
  });
  assert.throws(() => mount(root, () => Loop()), /Loop#\d+\.local\.count" changed inside a reactive function.*event handler/);
});

test("changing local state inside a computed is refused too", () => {
  const Derived = component({
    name: "Derived",
    local: { count: 0 },
    view: ({ local }) => {
      const doubled = computed(() => {
        local.count.set(1);
        return 2;
      });
      return el("p", {}, () => String(doubled.get()));
    },
  });
  assert.throws(() => mount(root, () => Derived()), /changed inside a reactive function/);
});

test("an action name may not collide with a store call", () => {
  const store = defineStore({
    name: "collide",
    state: { n: 0 },
    actions: ({ state }) => ({
      reset() {
        state.n.set(0);
      },
    }),
  });
  assert.throws(
    () =>
      component({
        name: "Collide",
        calls: { reset: store.actions.reset },
        local: { n: 0 },
        actions: ({ local }) => ({
          reset() {
            local.n.set(0);
          },
        }),
        view: () => el("p"),
      }),
    /Collide: "reset" is both in calls and in actions/
  );
});

test("the contract lists the local state and its actions", () => {
  const WithAction = component({
    name: "WithAction",
    local: { open: false, clicks: 0 },
    actions: ({ local }) => ({
      flip() {
        local.open.update((open) => !open);
        local.clicks.update((clicks) => clicks + 1);
      },
    }),
    view: () => el("p"),
  });
  assert.deepEqual(WithAction.contract.local, { state: ["open", "clicks"], actions: ["flip"] });
  assert.deepEqual(Toggle.contract.local, { state: ["open"], actions: [] });
  const Plain = component({ name: "Plain", view: () => el("p") });
  assert.deepEqual(Plain.contract.local, { state: [], actions: [] });
});

test("the journal shows each direct change and each component action", () => {
  const Pair = component({
    name: "Pair",
    local: { open: false, clicks: 0 },
    actions: ({ local }) => ({
      flip() {
        local.open.set(true);
        local.clicks.set(1);
      },
    }),
    view: ({ call, local }) =>
      el(
        "div",
        {},
        el("button", { attrs: { id: "direct" }, on: { click: () => local.clicks.set(5) } }),
        el("button", { attrs: { id: "action" }, on: { click: () => call.flip() } })
      ),
  });
  journal.enable();
  journal.clear();
  try {
    mount(root, () => Pair());
    (root.querySelector("#direct") as HTMLElement).click();
    (root.querySelector("#action") as HTMLElement).click();
    const lines = journal.entries.peek().flatMap((entry) => journal.format(entry));
    const text = lines.join("\n");
    assert.match(text, /Pair#\d+\.local\.clicks\.set\(5\)/);
    assert.match(text, /Pair#\d+\.actions\.flip\(\)/);
    assert.match(text, /Pair#\d+\.local\.open: false → true/);
    assert.equal(journal.entries.peek().length, 2); // the action's two writes are one entry
  } finally {
    journal.disable();
  }
});

test("a view combines local state and a store, each through its contract", () => {
  const store = defineStore({
    name: "titles",
    state: { title: "Bread" },
    actions: ({ state }) => ({
      rename(title: string) {
        state.title.set(title);
      },
    }),
  });
  const Editor = component({
    name: "Editor",
    reads: { title: store.state.title },
    calls: { rename: store.actions.rename },
    local: { draft: "" },
    view: ({ read, call, local }) =>
      el(
        "form",
        { on: { submit: (event) => (event.preventDefault(), call.rename(local.draft.peek())) } },
        el("input", { value: () => local.draft.get(), on: { input: (event) => local.draft.set(event.currentTarget.value) } }),
        el("output", {}, () => read.title.get())
      ),
  });
  mount(root, () => Editor());
  const input = root.querySelector("input")!;
  input.value = "Milk";
  input.dispatchEvent(new window.Event("input", { bubbles: true }) as unknown as Event);
  root.querySelector("form")!.requestSubmit();
  assert.equal(root.querySelector("output")!.textContent, "Milk");
});
