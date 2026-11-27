import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { createRouter } from "../src/router.ts";
import { component } from "../src/component.ts";
import { el, mount, match } from "../src/dom.ts";

const window = new Window({ url: "http://localhost/app/" });
Object.assign(globalThis, {
  window,
  document: window.document,
  location: window.location,
  history: window.history,
  addEventListener: window.addEventListener.bind(window),
  removeEventListener: window.removeEventListener.bind(window),
  Node: window.Node,
  Element: window.Element,
  DocumentFragment: window.DocumentFragment,
  MouseEvent: window.MouseEvent,
});

let root: HTMLElement;
beforeEach(() => {
  window.history.replaceState(null, "", "/app/");
  document.body.innerHTML = '<div id="app"></div>';
  root = document.getElementById("app") as HTMLElement;
});

let routers = 0;
const makeRouter = () =>
  createRouter({ name: `router${(routers += 1)}`, base: "/app", routes: { list: "/", task: "/tasks/:id" } });

/** A page switch, the way an app writes it: read the route through a contract, match on its name. */
function pages(router: ReturnType<typeof makeRouter>) {
  const Pages = component({
    name: `Pages${routers}`,
    reads: { route: router.state.route },
    view: ({ read }) =>
      el(
        "main",
        {},
        match(() => read.route.get(), "name", {
          list: () => el("p", {}, "all tasks"),
          task: (route) => el("p", {}, `task ${route.params.id}`),
          notFound: (route) => el("p", {}, `nothing at ${route.params.path}`),
        })
      ),
  });
  return Pages;
}

test("href builds the URL of a route, under the base, with encoded parameters", () => {
  const router = makeRouter();
  assert.equal(router.href({ name: "list" }), "/app/");
  assert.equal(router.href({ name: "task", params: { id: "a b" } }), "/app/tasks/a%20b");
});

test("the initial route comes from the address bar", () => {
  window.history.replaceState(null, "", "/app/tasks/42");
  const router = makeRouter();
  mount(root, pages(router));
  assert.equal(root.textContent, "task 42");
});

test("an unknown URL gives the notFound route", () => {
  window.history.replaceState(null, "", "/app/nope");
  const router = makeRouter();
  mount(root, pages(router));
  assert.equal(root.textContent, "nothing at /app/nope");
});

test("go changes the route and the address bar", () => {
  const router = makeRouter();
  const Nav = component({
    name: `Nav${routers}`,
    calls: { go: router.actions.go },
    view: ({ call }) => el("button", { on: { click: () => call.go({ name: "task", params: { id: "7" } }) } }),
  });
  mount(root, () => el("div", {}, Nav(), pages(router)()));
  root.querySelector("button")!.click();
  assert.equal(root.querySelector("p")!.textContent, "task 7");
  assert.equal(window.location.pathname, "/app/tasks/7");
});

test("a Link has the real href, navigates on a plain click, and marks the current page", () => {
  const router = makeRouter();
  mount(root, () =>
    el("div", {}, router.Link({ to: { name: "task", params: { id: "3" } }, children: "Task 3" }), pages(router)())
  );
  const link = root.querySelector("a")!;
  assert.equal(link.getAttribute("href"), "/app/tasks/3");
  assert.equal(link.getAttribute("aria-current"), null);
  link.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }) as unknown as Event);
  assert.equal(root.querySelector("p")!.textContent, "task 3");
  assert.equal(link.getAttribute("aria-current"), "page");
});

test("a Ctrl-click on a Link is left to the browser (new tab)", () => {
  const router = makeRouter();
  mount(root, () => el("div", {}, router.Link({ to: { name: "task", params: { id: "3" } }, children: "Task 3" }), pages(router)()));
  const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
  root.querySelector("a")!.dispatchEvent(event as unknown as Event);
  assert.equal(event.defaultPrevented, false);
  assert.equal(root.querySelector("p")!.textContent, "all tasks");
});

test("the router follows the back button", () => {
  const router = makeRouter();
  try {
    mount(root, pages(router));
    window.history.pushState(null, "", "/app/tasks/9"); // what the browser shows after "back"
    window.dispatchEvent(new window.PopStateEvent("popstate"));
    assert.equal(root.textContent, "task 9");
  } finally {
    router.stop();
  }
});

test("bad route tables are refused with the fix", () => {
  assert.throws(() => createRouter({ name: "r1", routes: { notFound: "/x" } }), /"notFound" is reserved.*Fix/);
  assert.throws(() => createRouter({ name: "r2", routes: { list: "tasks" } }), /must start with "\/".*Fix/);
  assert.throws(() => createRouter({ name: "r3", base: "app", routes: { list: "/" } }), /base "app" must start with "\/"/);
});

test("a URL with a malformed escape gives the notFound route instead of throwing", () => {
  window.history.replaceState(null, "", "/app/tasks/%E0");
  const router = makeRouter();
  mount(root, pages(router));
  assert.equal(root.textContent, "nothing at /app/tasks/%E0");
});
