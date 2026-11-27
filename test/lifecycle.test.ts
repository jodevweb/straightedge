// onMount, catchErrors and match.
import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { el, mount, when, each, onMount, catchErrors, match } from "../src/dom.ts";
import { signal } from "../src/signals.ts";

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

/** Silences console.error for the duration of fn (catchErrors logs every error), and returns the calls. */
function quietly(fn: () => void): unknown[][] {
  const spy = mock.method(console, "error", () => {});
  try {
    fn();
    return spy.mock.calls.map((call) => call.arguments);
  } finally {
    spy.mock.restore();
  }
}

// --- onMount -----------------------------------------------------------------

test("onMount runs once the node is in the document, not before", () => {
  const seen: boolean[] = [];
  mount(root, () => {
    const p = el("p");
    onMount(() => seen.push(p.isConnected));
    return p;
  });
  assert.deepEqual(seen, [true]);
});

test("onMount runs for a when branch shown later", () => {
  const open = signal(false);
  const seen: boolean[] = [];
  mount(root, () =>
    when(
      () => open.get(),
      () => {
        const input = el("input");
        onMount(() => seen.push(input.isConnected));
        return input;
      }
    )
  );
  assert.deepEqual(seen, []);
  open.set(true);
  assert.deepEqual(seen, [true]);
});

test("onMount runs for each new list row", () => {
  const items = signal([{ id: 1 }]);
  const mounted: number[] = [];
  mount(root, () =>
    el(
      "ul",
      {},
      each(() => items.get(), {
        key: (item) => item.id,
        render: (item) => {
          onMount(() => mounted.push(item.peek().id));
          return el("li");
        },
      })
    )
  );
  items.set([{ id: 1 }, { id: 2 }]);
  assert.deepEqual(mounted, [1, 2]);
});

test("onMount outside a component is refused", () => {
  assert.throws(() => onMount(() => {}), /onMount\(\) called outside a component.*Fix/);
});

// --- catchErrors -------------------------------------------------------------

test("catchErrors shows the fallback when rendering throws", () => {
  const logged = quietly(() => {
    mount(root, () =>
      catchErrors(
        () => {
          throw new Error("boom");
        },
        (error) => el("p", {}, `failed: ${(error as Error).message}`)
      )
    );
  });
  assert.equal(root.textContent, "failed: boom");
  assert.equal(logged.length, 1); // nothing fails silently
});

test("catchErrors catches an error thrown later by a reactive update", () => {
  const count = signal(0);
  quietly(() => {
    mount(root, () =>
      catchErrors(
        () =>
          el("p", {}, () => {
            if (count.get() > 1) throw new Error("too big");
            return String(count.get());
          }),
        (error) => el("p", {}, `failed: ${(error as Error).message}`)
      )
    );
    assert.equal(root.textContent, "0");
    count.set(2);
  });
  assert.equal(root.textContent, "failed: too big");
});

test("retry renders the content again", () => {
  let fails = true;
  let retry: (() => void) | undefined;
  quietly(() => {
    mount(root, () =>
      catchErrors(
        () => {
          if (fails) throw new Error("not yet");
          return el("p", {}, "ok");
        },
        (_error, again) => {
          retry = again;
          return el("p", {}, "failed");
        }
      )
    );
  });
  assert.equal(root.textContent, "failed");
  fails = false;
  retry!();
  assert.equal(root.textContent, "ok");
});

test("the nearest catchErrors handles the error; content around it stays", () => {
  const count = signal(0);
  quietly(() => {
    mount(root, () =>
      catchErrors(
        () =>
          el(
            "div",
            {},
            el("h1", {}, "title"),
            catchErrors(
              () =>
                el("p", {}, () => {
                  if (count.get() > 0) throw new Error("inner");
                  return "fine";
                }),
              () => el("p", {}, "inner fallback")
            )
          ),
        () => el("p", {}, "outer fallback")
      )
    );
    count.set(1);
  });
  assert.equal(root.textContent, "titleinner fallback");
});

test("without catchErrors, a reactive error still propagates", () => {
  const count = signal(0);
  mount(root, () =>
    el("p", {}, () => {
      if (count.get() > 0) throw new Error("unhandled");
      return "fine";
    })
  );
  assert.throws(() => count.set(1), /unhandled/);
});

// --- match -------------------------------------------------------------------

type Route =
  | { readonly name: "list" }
  | { readonly name: "task"; readonly id: string }
  | { readonly name: "notFound"; readonly path: string };

test("match renders the branch of the current case, and switches with the value", () => {
  const route = signal<Route>({ name: "list" });
  mount(root, () =>
    match(() => route.get(), "name", {
      list: () => el("p", {}, "all tasks"),
      task: (current) => el("p", {}, `task ${current.id}`),
      notFound: (current) => el("p", {}, `no page at ${current.path}`),
    })
  );
  assert.equal(root.textContent, "all tasks");
  route.set({ name: "task", id: "7" });
  assert.equal(root.textContent, "task 7");
  route.set({ name: "task", id: "8" }); // same case, other field: rebuilt
  assert.equal(root.textContent, "task 8");
  route.set({ name: "notFound", path: "/x" });
  assert.equal(root.textContent, "no page at /x");
});

test("match does not rebuild when an equal value comes back", () => {
  const route = signal<Route>({ name: "task", id: "1" });
  let builds = 0;
  mount(root, () =>
    match(() => route.get(), "name", {
      list: () => el("p"),
      task: () => {
        builds += 1;
        return el("p");
      },
      notFound: () => el("p"),
    })
  );
  route.set({ name: "task", id: "1" }); // a new object, same content
  assert.equal(builds, 1);
});

test("match with a missing case fails with the fix", () => {
  const value = { name: "other" } as unknown as Route;
  assert.throws(
    () =>
      mount(root, () =>
        match(() => value, "name", {
          list: () => el("p"),
          task: () => el("p"),
          notFound: () => el("p"),
        })
      ),
    /no case for name = "other".*Fix: add a "other" case/
  );
});
