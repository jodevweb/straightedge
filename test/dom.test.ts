import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { signal } from "../src/signals.ts";
import { el, when, each, mount } from "../src/dom.ts";
import { defineStyles } from "../src/styles.ts";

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

test("el creates an element with attributes, text and events", () => {
  let clicks = 0;
  const styles = defineStyles("dom-test", { primary: { color: "red" } });
  mount(root, () => el("button", { class: styles.primary, on: { click: () => clicks++ } }, "OK"));
  const button = root.querySelector("button")!;
  assert.equal(button.className, "dom-test-primary");
  assert.equal(button.textContent, "OK");
  button.click();
  assert.equal(clicks, 1);
});

test("a reactive text updates only its own node", () => {
  const count = signal(0);
  mount(root, () => el("p", {}, "Clicks: ", () => count.get()));
  const p = root.querySelector("p")!;
  const textNode = p.lastChild;
  count.set(3);
  assert.equal(p.textContent, "Clicks: 3");
  assert.equal(p.lastChild, textNode); // same node, not recreated
});

test("a reactive attribute follows its signal", () => {
  const done = signal(false);
  mount(root, () => el("input", { type: "checkbox", checked: () => done.get(), disabled: () => done.get() }));
  const input = root.querySelector("input")!;
  assert.equal(input.checked, false);
  assert.equal(input.hasAttribute("disabled"), false);
  done.set(true);
  assert.equal(input.checked, true);
  assert.equal(input.hasAttribute("disabled"), true);
});

test("a React-style mistake gives the fix", () => {
  // The compiler already rejects these lines (see types.check.ts); here we check
  // the runtime guard, for untyped code.
  // @ts-expect-error -- deliberately invalid prop
  assert.throws(() => el("button", { onClick: () => {} }), /on: \{ click/);
  // @ts-expect-error -- deliberately invalid prop
  assert.throws(() => el("div", { className: "x" }), /use "class"/);
  // @ts-expect-error -- deliberately invalid prop
  assert.throws(() => el("div", { "aria-label": "x" }), /attrs/);
});

test("when switches branch only when the condition changes", () => {
  const count = signal(0);
  let builds = 0;
  mount(root, () =>
    el(
      "div",
      {},
      when(
        () => count.get() > 0,
        () => {
          builds += 1;
          return el("span", {}, "positive");
        },
        () => el("em", {}, "zero")
      )
    )
  );
  assert.equal(root.textContent, "zero");
  count.set(1);
  assert.equal(root.textContent, "positive");
  count.set(2);
  count.set(3);
  assert.equal(builds, 1); // the branch was not rebuilt
  count.set(0);
  assert.equal(root.textContent, "zero");
});

test("each keeps existing rows and updates their content", () => {
  const items = signal([
    { id: 1, title: "a" },
    { id: 2, title: "b" },
  ]);
  mount(root, () =>
    el(
      "ul",
      {},
      each(() => items.get(), {
        key: (item) => item.id,
        render: (item) => el("li", {}, () => item.get().title),
      })
    )
  );
  const [first, second] = root.querySelectorAll("li");
  items.set([
    { id: 2, title: "B" },
    { id: 3, title: "c" },
    { id: 1, title: "a" },
  ]);
  const lis = [...root.querySelectorAll("li")];
  assert.deepEqual(
    lis.map((li) => li.textContent),
    ["B", "c", "a"]
  );
  assert.equal(lis[0], second); // row moved, not recreated
  assert.equal(lis[2], first);
});

test("each reports a duplicate key", () => {
  assert.throws(
    () => mount(root, () => el("ul", {}, each(() => [{ id: 1 }, { id: 1 }], { key: (i) => i.id, render: () => el("li") }))),
    /appears twice/
  );
});

test("unmount disposes the bindings", () => {
  const count = signal(0);
  let reads = 0;
  const unmount = mount(root, () =>
    el("p", {}, () => {
      reads += 1;
      return count.get();
    })
  );
  unmount();
  count.set(1);
  assert.equal(reads, 1);
  assert.equal(root.innerHTML, "");
});

test("a select takes its bound value once its options exist", () => {
  const select = el("select", { value: () => "b" }, el("option", { value: "a" }, "A"), el("option", { value: "b" }, "B"));
  assert.equal(select.value, "b");
});
