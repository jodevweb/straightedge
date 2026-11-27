import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { defineStore, CALL } from "../src/store.ts";
import { mount } from "../src/dom.ts";
import { journal } from "../src/journal.ts";
import { JournalPanel } from "../src/devtools.ts";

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
  journal.enable();
  journal.clear();
});
afterEach(() => journal.disable());

const counter = defineStore({
  name: "devtools-counter",
  state: { count: 0, flag: false },
  actions: ({ state }) => ({
    increment() {
      state.count.update((n) => n + 1);
    },
    flip() {
      state.flag.update((flag) => !flag);
    },
  }),
});

test("the panel lists entries newest first, with their changes", () => {
  mount(root, JournalPanel);
  assert.match(root.textContent ?? "", /Nothing yet/);
  counter.actions.flip[CALL]();
  counter.actions.increment[CALL]();
  const items = [...root.querySelectorAll("li")].map((li) => li.textContent ?? "");
  assert.equal(items.length, 2);
  assert.match(items[0] ?? "", /devtools-counter\.actions\.increment\(\).*count: 0 → 1/);
  assert.match(items[1] ?? "", /devtools-counter\.actions\.flip\(\)/);
  assert.match(root.textContent ?? "", /2 entries/);
});

test("a growing group updates in place", () => {
  mount(root, JournalPanel);
  counter.actions.increment[CALL]();
  counter.actions.increment[CALL]();
  const items = [...root.querySelectorAll("li")].map((li) => li.textContent ?? "");
  assert.equal(items.length, 1);
  assert.match(items[0] ?? "", /×2/);
});

test("Clear empties the journal", () => {
  mount(root, JournalPanel);
  counter.actions.flip[CALL]();
  root.querySelector("button")!.click();
  assert.equal(journal.entries.peek().length, 0);
  assert.match(root.textContent ?? "", /Nothing yet/);
});

test("the panel says when the journal is off", () => {
  journal.disable();
  mount(root, JournalPanel);
  assert.match(root.textContent ?? "", /journal is off.*journal\.enable\(\)/);
});
