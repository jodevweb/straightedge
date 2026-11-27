# Straightedge

A TypeScript UI framework for code that is **written by an AI and reviewed by a human**.

Most frameworks optimize for typing less. Straightedge optimizes for reading and verifying: everything a piece
of code can do is declared up front, the wrong thing does not compile, clean architecture is the only one that
passes the tests, and every error tells you how to fix it.

```tsx
export const TodoItem = component({
  name: "TodoItem",
  calls: { toggle: todoStore.actions.toggleTodo },           // everything it can trigger
  local: { editing: false },                                  // its own state, per instance
  view: ({ call, local }, { todo }: { todo: ReadonlySignal<Todo> }) => (
    <li class={styles.item} onDblclick={() => local.editing.set(true)}>
      {() => todo.get().title}
    </li>
  ),
});
```

JSX is only a way of writing `el()`: views run once, a function is a reactive binding, no virtual DOM.

## What you get

- **Fine-grained reactivity, no virtual DOM.** Components run once; only the text or attribute that depends on a
  changed value updates.
- **Stores with a write guard.** State changes only inside declared actions, checked by the compiler and at run time.
- **Contracts.** A component or store sees only what it declares in `reads` and `calls`.
- **Tasks for async work.** `onStart → run → onSuccess / onError`, with mandatory error handling and concurrency.
- **A journal.** Every action and what it changed, readable without opening the code.
- **A typed router.** The URL is store state: `match()` forces every page (and "not found") to be handled.
- **Error boundaries and lifecycle.** `catchErrors()` shows a fallback instead of a broken page; `onMount()` runs
  code once a node is in the document.
- **Full stack, typed end to end.** `defineApi` declares endpoints and live events once; the server implements
  them (`straightedge/server`), the browser calls them (`connect`). Inputs and outputs are validated on both sides
  with the same schemas (`schema`), and forms (`defineForm`) show the same messages.
- **Testing that reads like a story.** `straightedge/testing`: `render`, `screen.getByRole`, `user.click`,
  `await settle()` (waits for every running task).
- **Dev server and build.** esbuild, a reload that keeps every store's state, type and architecture errors in an
  overlay, and a production build with a size report.
- **Enforced architecture.** Features with a single entry point, declared dependencies, no cycles, per-feature CSS.
  Violations fail `npm test` with the file and the fix.

## Getting started

```sh
npm install
npm test        # types + architecture + tests
npm run dev           # the todo example on http://localhost:5180/
npm run tracker:dev   # Tracker, the full-stack example (see examples/tracker/README.md)
npm run build:app -- examples/todo
npm run new:feature -- profile --store --component ProfileCard
```

Requires Node 24+. See `examples/todo` for a small app, `examples/tracker` for a full-stack one (start with its 5-minute tour), `ROADMAP.md` for the design decisions, and
`CONTRACTS.md` for the generated report of who reads and triggers what.

Status: experimental. License: MIT.
