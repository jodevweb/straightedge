// The JSX runtime (src/jsx-runtime.ts), run through tools/tsx-loader.ts: JSX is el(), nothing more.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { component, defineStyles, mount, signal } from "straightedge";
import type { Child } from "straightedge";
import { jsx } from "straightedge/jsx-runtime";

const window = new Window();
Object.assign(globalThis, {
  document: window.document,
  Node: window.Node,
  Element: window.Element,
  DocumentFragment: window.DocumentFragment,
  MouseEvent: window.MouseEvent,
});

let root: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  root = document.getElementById("app") as HTMLElement;
});

const styles = defineStyles("jsx-test", { box: { display: "flex" }, active: { color: "red" } });

test("intrinsic props are those of el(): class, id, title, form controls", () => {
  const input = (<input id="name" class={styles.box} title="Your name" placeholder="Name" value="Ada" disabled />) as HTMLInputElement;
  assert.equal(input.tagName, "INPUT");
  assert.equal(input.id, "name");
  assert.equal(input.getAttribute("class"), "jsx-test-box");
  assert.equal(input.getAttribute("title"), "Your name");
  assert.equal(input.getAttribute("placeholder"), "Name");
  assert.equal(input.value, "Ada"); // a DOM property, as with el()
  assert.equal(input.hasAttribute("disabled"), true);
});

test("onX props are DOM events, with the exact element as currentTarget", () => {
  const seen: string[] = [];
  const button = (
    <button onClick={(event) => seen.push(`click ${event.currentTarget.tagName}`)} onDblclick={() => seen.push("dblclick")}>
      Go
    </button>
  ) as HTMLButtonElement;
  button.click();
  button.dispatchEvent(new window.MouseEvent("dblclick") as unknown as MouseEvent);
  assert.deepEqual(seen, ["click BUTTON", "dblclick"]);
});

test("aria-*, data-* and role are written directly; other attributes go through attrs", () => {
  const label = signal("Close");
  const node = (
    <div role="dialog" aria-label={() => label.get()} data-id="d1" attrs={{ tabindex: "0" }}>
      x
    </div>
  ) as HTMLDivElement;
  assert.equal(node.getAttribute("role"), "dialog");
  assert.equal(node.getAttribute("aria-label"), "Close");
  assert.equal(node.getAttribute("data-id"), "d1");
  assert.equal(node.getAttribute("tabindex"), "0");
  label.set("Dismiss");
  assert.equal(node.getAttribute("aria-label"), "Dismiss"); // a function is a reactive binding
});

test("a function child is a reactive text binding; a function prop a reactive prop", () => {
  const count = signal(1);
  mount(root, () => (
    <p class={() => [styles.box, count.get() > 1 && styles.active]}>
      Count: {() => count.get()}
    </p>
  ));
  const p = root.querySelector("p")!;
  assert.equal(p.textContent, "Count: 1");
  assert.equal(p.getAttribute("class"), "jsx-test-box");
  count.set(2);
  assert.equal(p.textContent, "Count: 2");
  assert.equal(p.getAttribute("class"), "jsx-test-box jsx-test-active");
});

test("a component receives its props and its children", () => {
  const Panel = component({
    name: "JsxPanel",
    view: (_context, { title, children }: { title: string; children: Child }) => (
      <section>
        <h2>{title}</h2>
        {children}
      </section>
    ),
  });
  mount(root, () => (
    <Panel title="Tasks">
      <p>one</p>
      <p>two</p>
    </Panel>
  ));
  assert.equal(root.innerHTML, "<section><h2>Tasks</h2><p>one</p><p>two</p></section>");

  root.innerHTML = "";
  mount(root, () => <Panel title="Single">alone</Panel>);
  assert.equal(root.innerHTML, "<section><h2>Single</h2>alone</section>");
});

test("a fragment places several nodes without a wrapper", () => {
  mount(root, () => (
    <>
      <p>a</p>
      <p>b</p>
    </>
  ));
  assert.equal(root.innerHTML, "<p>a</p><p>b</p>");
});

test("key is refused at compile time and at run time, with the fix", () => {
  assert.throws(
    () => (
      <div
        // @ts-expect-error: no key in Straightedge (lists go through each())
        key="a"
      />
    ),
    /\[straightedge\] JSX key: not used\. Fix: .*each\(/
  );
  // Untyped code calling the runtime directly gets the same error.
  assert.throws(() => jsx("div", {}, "a"), /JSX key/);
});

test("on={...} is refused at compile time and at run time: in JSX, events are props", () => {
  assert.throws(
    () => (
      <button
        // @ts-expect-error: in JSX, events are onClick={...}
        on={{ click: () => {} }}
      />
    ),
    /\[straightedge\] <button on=\{\.\.\.\}>: in JSX, events are props\. Fix: onClick/
  );
});

test("an unknown prop is refused at compile time and at run time, as with el()", () => {
  assert.throws(
    () => (
      <div
        // @ts-expect-error: free-form attributes go through attrs
        tabindex="0"
      />
    ),
    /Unknown prop "tabindex" on <div>.*attrs/
  );
});
