import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { defineStyles, stylesheetOf } from "../src/styles.ts";
import { el, mount } from "../src/dom.ts";
import { signal } from "../src/signals.ts";
import type { ClassName } from "../src/styles.ts";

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

test("defineStyles prefixes classes with the scope and generates the CSS", () => {
  const styles = defineStyles("cards", {
    titleDone: { textDecoration: "line-through", webkitUserSelect: "none" },
    item: { display: "flex", "&:hover": { color: "red" }, "@media (max-width: 600px)": { display: "block" } },
  });
  assert.equal(styles.titleDone, "cards-title-done");
  assert.equal(styles.item, "cards-item");

  const css = stylesheetOf("cards") ?? "";
  assert.match(css, /\.cards-title-done \{\n  text-decoration: line-through;\n  -webkit-user-select: none;\n\}/);
  assert.match(css, /\.cards-item:hover \{\n  color: red;\n\}/);
  assert.match(css, /@media \(max-width: 600px\) \{\n\.cards-item \{\n  display: block;\n\}\n\}/);
  assert.ok(document.head.querySelector('style[data-straightedge-styles="cards"]'), "the stylesheet is injected");
});

test("a scope can only be declared once", () => {
  defineStyles("once", { a: { color: "red" } });
  assert.throws(() => defineStyles("once", { b: { color: "blue" } }), /called twice/);
});

test("the scope and the keys are checked", () => {
  assert.throws(() => defineStyles("Bad Scope", { a: {} }), /feature name/);
  assert.throws(() => defineStyles("keys", { "title-done": {} }), /camelCase/);
});

test("class accepts a reactive list and ignores falsy values", () => {
  const styles = defineStyles("list", { base: {}, on: {} });
  const active = signal(false);
  mount(root, () => el("p", { class: () => [styles.base, active.get() && styles.on] }));
  const p = root.querySelector("p")!;
  assert.equal(p.className, "list-base");
  active.set(true);
  assert.equal(p.className, "list-base list-on");
});

test("an unknown class is rejected at runtime", () => {
  const forged = "invented" as ClassName;
  assert.throws(() => mount(root, () => el("div", { class: forged })), /Unknown class "invented" on <div>/);
});

test("attrs.class and attrs.style are rejected at runtime", () => {
  const sneaky = { attrs: { class: "x" } } as unknown as Parameters<typeof el<"div">>[1];
  assert.throws(() => el("div", sneaky), /class/);
  const inline = { attrs: { style: "color: red" } } as unknown as Parameters<typeof el<"div">>[1];
  assert.throws(() => el("div", inline), /style/);
});
