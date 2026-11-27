// straightedge/testing, exercised on real Straightedge components (el(), stores, tasks, the router).
// The testing module is imported first: it installs the DOM before anything else runs.
import { render, screen, user, settle, cleanup, autoCleanup, within, installDom, journalLines } from "../src/testing.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { el, when, each } from "../src/dom.ts";
import { component } from "../src/component.ts";
import { defineStore, CALL } from "../src/store.ts";
import type { ActionRef } from "../src/store.ts";
import { createRouter } from "../src/router.ts";
import { runningTasks } from "../src/task.ts";

autoCleanup();

const call = <A extends unknown[]>(ref: ActionRef<A>, ...args: A): void => ref[CALL](...args);

// --- A small app: todos saved through a slow fake API --------------------------------

interface Todo {
  readonly id: number;
  readonly title: string;
  readonly saving: boolean;
}

/** A fake server: answers after `delayMs`, like the example app's. */
function fakeApi(delayMs: number) {
  let nextId = 1;
  return {
    save: (title: string): Promise<Todo> =>
      new Promise((resolve, reject) =>
        setTimeout(() => (title === "boom" ? reject(new Error("server down")) : resolve({ id: nextId++, title, saving: false })), delayMs)
      ),
  };
}

let stores = 0;
function todoApp(delayMs = 30) {
  const api = fakeApi(delayMs);
  const store = defineStore({
    name: `todos${(stores += 1)}`,
    state: { todos: [] as readonly Todo[], draft: "", error: null as string | null },
    actions: ({ state }) => ({
      setDraft(text: string) {
        state.draft.set(text);
      },
    }),
    tasks: ({ task }) => ({
      create: task({
        concurrency: "parallel",
        onStart: ({ state }, title: string) => {
          state.todos.update((todos) => [...todos, { id: -1, title, saving: true }]);
          state.draft.set("");
        },
        run: (_tools, title) => api.save(title),
        onSuccess: ({ state }, saved) => state.todos.update((todos) => todos.map((t) => (t.id === -1 ? saved : t))),
        onError: ({ state }, error) => {
          state.todos.update((todos) => todos.filter((t) => t.id !== -1));
          state.error.set(error instanceof Error ? error.message : "unknown");
        },
      }),
    }),
  });

  const TodoPage = component({
    name: `TodoPage${stores}`,
    reads: { todos: store.state.todos, draft: store.state.draft, error: store.state.error },
    calls: { setDraft: store.actions.setDraft, create: store.tasks.create.start },
    view: ({ read, call }) =>
      el(
        "section",
        {},
        el("h1", {}, "Todos"),
        el(
          "form",
          {
            attrs: { "aria-label": "New todo" },
            on: {
              submit: (event) => {
                event.preventDefault();
                if (read.draft.peek().trim() !== "") call.create(read.draft.peek());
              },
            },
          },
          el("label", { for: "new-todo" }, "Title"),
          el("input", {
            id: "new-todo",
            value: () => read.draft.get(),
            on: { input: (event) => call.setDraft(event.currentTarget.value) },
          }),
          el("button", { type: "submit", disabled: () => read.draft.get().trim() === "" }, "Add")
        ),
        when(
          () => read.error.get() !== null,
          () => el("p", { attrs: { role: "alert" } }, () => `Failed: ${read.error.get()}`)
        ),
        el(
          "ul",
          {},
          each(() => read.todos.get(), {
            key: (todo) => todo.id,
            render: (todo) => el("li", {}, () => todo.get().title, () => (todo.get().saving ? " (saving…)" : "")),
          })
        )
      ),
  });
  return { store, TodoPage };
}

// --- Rendering and queries ------------------------------------------------------------

test("render mounts into document.body and screen finds what a user sees", () => {
  const { TodoPage } = todoApp();
  const view = render(() => TodoPage());
  assert.ok(view.container.isConnected);
  assert.equal(screen.getByRole("heading", { level: 1 }).textContent, "Todos");
  assert.ok(screen.getByRole("heading", { name: "Todos" }) === view.getByText("Todos"));
  assert.ok(screen.getByLabel("Title") === screen.getByRole("textbox", { name: "Title" }));
  assert.equal(screen.getByRole("form", { name: "New todo" }).tagName, "FORM");
  assert.ok(screen.queryByRole("alert") === null);
  assert.doesNotMatch(view.html(), /<!--/); // markers are left out of html()
});

test("cleanup unmounts and empties the page", () => {
  const view = render(() => el("p", {}, "temporary"));
  cleanup();
  assert.equal(view.container.isConnected, false);
  assert.ok(screen.queryByText("temporary") === null);
  view.unmount(); // already unmounted: nothing happens
});

test("getByText: exact after whitespace normalization, or a RegExp; the closest element wins", () => {
  render(() =>
    el("div", {}, el("p", {}, "  Hello\n   ", el("b", {}, "world")), el("ul", {}, el("li", {}, "Bread", el("button", {}, "Delete"))))
  );
  assert.equal(screen.getByText("Hello world").tagName, "P"); // across inline elements
  assert.equal(screen.getByText("world").tagName, "B");
  assert.equal(screen.getByText("Bread").tagName, "LI"); // its own text, beside a button
  assert.equal(screen.getByText(/^Hel/).tagName, "P");
  assert.equal(screen.getByText("Hello").tagName, "P"); // the element's own text counts too
  assert.ok(screen.queryByText("Hell") === null); // not a substring match
  assert.equal(screen.getAllByText(/e/).length >= 3, true);
});

test("hidden elements are never found", () => {
  render(() =>
    el(
      "div",
      {},
      el("p", { hidden: true }, "secret"),
      el("div", { attrs: { "aria-hidden": "true" } }, el("button", {}, "Ghost")),
      el("p", {}, "shown")
    )
  );
  assert.ok(screen.queryByText("secret") === null);
  assert.ok(screen.queryByRole("button") === null);
  assert.ok(screen.getByText("shown"));
});

test("implicit roles and accessible names", () => {
  render(() =>
    el(
      "div",
      {},
      el("a", { href: "/x" }, "Home"),
      el("button", { attrs: { "aria-label": "Close" } }, "×"),
      el("label", {}, "Done ", el("input", { type: "checkbox" })),
      el("span", { id: "pick" }, "Colour"),
      el("select", { attrs: { "aria-labelledby": "pick" } }, el("option", { value: "r" }, "Red"), el("option", { value: "g" }, "Green")),
      el("input", { type: "submit", value: "Send" }),
      el("textarea", { attrs: { "aria-label": "Notes" } }),
      el("output", {}, "3 left"),
      el("dialog", { attrs: { open: true, "aria-label": "Confirm" } }, el("h2", {}, "Sure?")),
      el("ol", {}, el("li", {}, "one"), el("li", {}, "two"))
    )
  );
  assert.equal(screen.getByRole("link", { name: "Home" }).getAttribute("href"), "/x");
  assert.ok(screen.getByRole("button", { name: "Close" }));
  assert.equal(screen.getByRole("checkbox", { name: "Done" }).checked, false);
  assert.equal(screen.getByRole("combobox", { name: "Colour" }).value, "r");
  assert.ok(screen.getByRole("button", { name: "Send" }));
  assert.equal(screen.getByLabel("Notes").tagName, "TEXTAREA");
  assert.equal(screen.getByRole("status").textContent, "3 left");
  assert.ok(screen.getByRole("heading", { level: 2, name: "Sure?" }));
  assert.equal(screen.getAllByRole("listitem").length, 2);
  assert.equal(screen.getByRole("list").tagName, "OL");
  const dialog = screen.getByRole("dialog", { name: "Confirm" });
  assert.equal(within(dialog).getByRole("heading").textContent, "Sure?");
  assert.ok(within(dialog).queryByRole("link") === null);
});

// --- Error messages: what was searched, what is there, the fix -----------------------------

test("a missing text lists the visible text and suggests the fix", () => {
  render(() => el("div", {}, el("p", {}, "Saving your work"), el("button", {}, "Cancel")));
  assert.throws(
    () => screen.getByText("Saving"),
    (error: Error) => {
      assert.match(error.message, /^\[straightedge\] screen\.getByText\("Saving"\): nothing found/);
      assert.match(error.message, /Visible text: "Saving your work", "Cancel"/);
      assert.match(error.message, /Close: "Saving your work"/);
      assert.match(error.message, /RegExp.*\/Saving\//);
      assert.match(error.message, /findByText/);
      return true;
    }
  );
});

test("several matches: the error lists them and points to getAll* or a precise name", () => {
  render(() => el("div", {}, el("button", {}, "Delete"), el("button", {}, "Delete")));
  assert.throws(() => screen.getByRole("button", { name: "Delete" }), /2 elements match: <button "Delete">.*Fix: use getAllByRole\(\.\.\.\) if several are expected.*within/);
  assert.throws(() => screen.getByText("Delete"), /getAllByText/);
  assert.throws(() => screen.queryByText("Delete"), /2 elements match/); // query* tolerates zero, not several
});

test("a missing role lists the roles and names found, and the near misses", () => {
  const { TodoPage } = todoApp();
  render(() => TodoPage());
  assert.throws(
    () => screen.getByRole("button", { name: "Save" }),
    (error: Error) => {
      assert.match(error.message, /screen\.getByRole\("button", \{ name: "Save" \}\): nothing found/);
      assert.match(error.message, /There are 1 "button" but with other names: button "Add"/);
      assert.match(error.message, /heading \(level 1\) "Todos"/);
      assert.match(error.message, /textbox "Title"/);
      assert.match(error.message, /Fix:/);
      return true;
    }
  );
  assert.throws(() => screen.getByRole("checkbox"), /There is no "checkbox" here/);
  assert.throws(() => screen.getByLabel("Name"), /Form controls found: textbox "Title".*Fix:.*<label for="id">/);
});

test("a role typed as a native element refuses a look-alike with the fix", () => {
  render(() => el("div", { attrs: { role: "checkbox", "aria-label": "Fake" } }));
  assert.throws(() => screen.getByRole("checkbox"), /found <div "Fake"> with role="checkbox".*native <input>.*Fix:/);
});

// --- user: events like a browser -----------------------------------------------------------

test("type fires one input event per character, so bindings and the journal behave as in a browser", async () => {
  const { TodoPage, store } = todoApp();
  render(() => TodoPage());
  const lines = await journalLines(() => user.type(screen.getByLabel("Title"), "Bread"));
  assert.deepEqual(lines, [`${store.actions.setDraft.label}("Bread") ×5`, `    ${store.state.draft.label}: "" → "Bread"`]);
  assert.equal(screen.getByRole("button", { name: "Add" }).hasAttribute("disabled"), false);
});

test("Enter in a field submits its form; settle() waits for the task and its fake API", async () => {
  const { TodoPage } = todoApp(30);
  render(() => TodoPage());
  await user.type(screen.getByLabel("Title"), "Bread");
  await user.press("Enter");
  // user.* never waits for tasks: the optimistic row is there, the save is not done.
  assert.ok(screen.getByText("Bread (saving…)"));
  assert.equal(screen.getByLabel("Title").value, "");
  await settle();
  assert.ok(screen.getByRole("listitem", { name: "Bread" }));
  assert.deepEqual(runningTasks(), []);
});

test("findByText waits for what a task shows later", async () => {
  const { TodoPage } = todoApp(30);
  render(() => TodoPage());
  await user.type(screen.getByLabel("Title"), "boom");
  await user.click(screen.getByRole("button", { name: "Add" }));
  const alert = await screen.findByRole("alert");
  assert.equal(alert.textContent, "Failed: server down");
  assert.ok(screen.queryByRole("listitem") === null);
});

test("findBy* fails after its timeout with what is there and the running tasks", async () => {
  const { TodoPage } = todoApp(200);
  render(() => TodoPage());
  await user.type(screen.getByLabel("Title"), "slow");
  await user.press("Enter");
  await assert.rejects(screen.findByText("slow", { timeout: 30 }), (error: Error) => {
    assert.match(error.message, /screen\.findByText\("slow"\): nothing appeared within 30 ms/);
    assert.match(error.message, /Still running: todos\d+\.tasks\.create\./);
    assert.match(error.message, /Visible text: .*"slow \(saving…\)"/);
    return true;
  });
  await settle();
});

test("settle() fails after its timeout and names the task still running", async () => {
  let release!: () => void;
  const store = defineStore({
    name: "stuck",
    state: { done: false },
    tasks: ({ task }) => ({
      wait: task({
        concurrency: "ignore",
        run: () => new Promise<void>((resolve) => (release = resolve)),
        onSuccess: ({ state }) => state.done.set(true),
        onError: () => {},
      }),
    }),
  });
  call(store.tasks.wait.start);
  await assert.rejects(settle({ timeout: 40 }), /settle\(\): after 40 ms, stuck\.tasks\.wait is still running.*Fix: make the fake answer, cancel the task, or wait longer: settle\(\{ timeout: 80 \}\)/);
  release();
  await settle();
  assert.deepEqual(runningTasks(), []);
});

test("cleanup fails a test that leaves a task running (its answer would land in the next test)", async () => {
  const store = defineStore({
    name: "leftover",
    state: {},
    tasks: ({ task }) => ({
      forever: task({ concurrency: "restart", run: () => new Promise<void>(() => {}), onError: () => {} }),
    }),
  });
  call(store.tasks.forever.start);
  assert.throws(() => cleanup(), /The test ended while leftover\.tasks\.forever is still running.*Fix: `await settle\(\)`/);
  cleanup({ allowRunningTasks: true });
  call(store.tasks.forever.cancel); // a cancelled run is no longer waited for
  assert.deepEqual(runningTasks(), []);
  await settle();
});

test("user refuses disabled, hidden and detached elements, as a user could not reach them", async () => {
  const { TodoPage } = todoApp();
  render(() => TodoPage());
  const add = screen.getByRole("button", { name: "Add" });
  await assert.rejects(user.click(add), /user\.click\(<button "Add">\): it is disabled, a user could not use it\. Fix:/);

  const view = render(() => el("div", {}, el("button", { hidden: true }, "Hidden"), el("fieldset", { attrs: { disabled: true } }, el("input", {}))));
  await assert.rejects(user.click(view.container.querySelector("button")!), /the element is hidden.*Fix:/);
  await assert.rejects(user.type(view.container.querySelector("input")!, "x"), /inside a disabled <fieldset>/);

  const gone = view.container.querySelector("button")!;
  view.unmount();
  await assert.rejects(user.click(gone), /no longer in the page.*Fix: query it again/);
});

test("user.type refuses what does not take text, and press refuses unknown key names", async () => {
  render(() => el("div", {}, el("input", { type: "checkbox", attrs: { "aria-label": "Done" } }), el("input", { attrs: { readonly: true, "aria-label": "Id" } })));
  await assert.rejects(user.type(screen.getByLabel("Done"), "x"), /does not take typed text\. Fix: use user\.check/);
  await assert.rejects(user.type(screen.getByLabel("Id"), "x"), /read-only/);
  await assert.rejects(user.press("enter"), /unknown key name\. Fix: use "Enter"/);
  await assert.rejects(user.press("Space"), /Fix: use " "/);
});

test("click, dblclick, check, uncheck and select fire the events an app listens to", async () => {
  const events: string[] = [];
  render(() =>
    el(
      "div",
      {},
      el("button", { on: { click: () => events.push("click"), dblclick: () => events.push("dblclick") } }, "Open"),
      el("label", {}, "Done", el("input", { type: "checkbox", on: { change: (e) => events.push(`checked=${e.currentTarget.checked}`) } })),
      el(
        "select",
        { attrs: { "aria-label": "Size" }, on: { change: (e) => events.push(`size=${e.currentTarget.value}`) } },
        el("option", { value: "s" }, "Small"),
        el("option", { value: "l" }, "Large")
      )
    )
  );
  await user.dblclick(screen.getByRole("button", { name: "Open" }));
  assert.deepEqual(events.splice(0), ["click", "click", "dblclick"]);

  const done = screen.getByRole("checkbox", { name: "Done" });
  await user.check(done);
  await assert.rejects(user.check(done), /already checked, a click would uncheck it/);
  await user.uncheck(done);
  assert.deepEqual(events.splice(0), ["checked=true", "checked=false"]);

  const size = screen.getByRole("combobox", { name: "Size" });
  await user.select(size, "Large"); // by visible text
  await user.select(size, "s"); // by value
  assert.deepEqual(events.splice(0), ["size=l", "size=s"]);
  await assert.rejects(user.select(size, "Medium"), /no such option\. Options \(value "text"\): "s" "Small", "l" "Large"/);
});

test("change fires when an edited field loses the focus, as in a browser", async () => {
  const events: string[] = [];
  render(() =>
    el(
      "div",
      {},
      el("input", { attrs: { "aria-label": "Name" }, on: { change: () => events.push("change"), blur: () => events.push("blur") } }),
      el("button", {}, "Next")
    )
  );
  const name = screen.getByLabel("Name");
  await user.type(name, "Ada");
  assert.deepEqual(events, []);
  await user.blur(name);
  assert.deepEqual(events.splice(0), ["change", "blur"]);
  await user.focus(name);
  await user.click(screen.getByRole("button", { name: "Next" })); // unchanged: blur only
  assert.deepEqual(events.splice(0), ["blur"]);
  await assert.rejects(user.blur(name), /does not have the focus/);
});

test("Tab moves the focus, Space toggles a checkbox, Backspace deletes, clear empties", async () => {
  render(() =>
    el("div", {}, el("input", { attrs: { "aria-label": "First" } }), el("input", { type: "checkbox", attrs: { "aria-label": "Agree" } }))
  );
  const first = screen.getByLabel("First");
  await user.type(first, "abc");
  await user.press("Backspace");
  assert.equal(first.value, "ab");
  await user.press("Tab");
  assert.ok(document.activeElement === screen.getByLabel("Agree"));
  await user.press(" ");
  assert.equal(screen.getByRole("checkbox", { name: "Agree" }).checked, true);
  await user.clear(first);
  assert.equal(first.value, "");
});

test("Enter does not submit when the submit button is disabled; submit() requires a form", async () => {
  const { TodoPage } = todoApp();
  render(() => TodoPage());
  await user.press("Enter", screen.getByLabel("Title")); // empty draft: Add is disabled
  assert.ok(screen.queryByRole("listitem") === null);
  await assert.rejects(user.submit(screen.getByLabel("Title")), /not a <form>\. Fix:/);
  await user.type(screen.getByLabel("Title"), "Milk");
  await user.submit(screen.getByRole("form", { name: "New todo" }));
  await settle();
  assert.ok(screen.getByRole("listitem", { name: "Milk" }));
});

test("journalLines leaves out what varies between runs (entry numbers, durations)", async () => {
  const { TodoPage, store } = todoApp(10);
  render(() => TodoPage());
  await user.type(screen.getByLabel("Title"), "A");
  const lines = await journalLines(async () => {
    await user.press("Enter");
    await settle();
  });
  const task = store.tasks.create.start.label.replace(/\.start$/, "");
  assert.equal(lines[0], `${task} [run 1] ▶ start("A")`);
  assert.ok(lines.includes(`${task} [run 1] ✔ success`));
});

// --- Router links ---------------------------------------------------------------------------

test("a router Link navigates on a user click", async () => {
  installDom({ url: "http://localhost/app/" });
  const router = createRouter({ name: "testingRouter", base: "/app", routes: { list: "/", task: "/tasks/:id" } });
  try {
    const Page = component({
      name: "RouterPage",
      reads: { route: router.state.route },
      view: ({ read }) =>
        el(
          "main",
          {},
          router.Link({ to: { name: "task", params: { id: "3" } }, children: "Task 3" }),
          el("p", {}, () => `page: ${read.route.get().name}`)
        ),
    });
    render(() => Page());
    assert.ok(screen.getByText("page: list"));
    await user.click(screen.getByRole("link", { name: "Task 3" }));
    assert.ok(screen.getByText("page: task"));
    assert.equal(location.pathname, "/app/tasks/3");
  } finally {
    router.stop();
  }
});

test("console.log of an element is short, not happy-dom's object graph", () => {
  render(() => el("button", {}, "Save"));
  assert.equal(inspect(screen.getByRole("button")), '<button "Save">');
});
