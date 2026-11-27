# Straightedge roadmap

## The idea
AI writes the code. Humans review it, make the decisions, and own the product.
So the framework is optimized for **reviewing and verifying**, not for typing fast.

## Principles
1. **Explicit over concise.** Verbosity costs an AI nothing. Ambiguity costs a reviewer a lot.
2. **No hidden magic.** No implicit rules (like React's "rules of hooks"). What happens can be read in the code.
3. **Errors surface as early as possible**: compile time > test time > run time.
4. **Every error message gives the cause and the fix**, readable by a human and by an AI.
5. **Small API surface.** Few primitives, one way to do each thing.

## Milestones

### Learning version
- [x] Reactivity: signal, computed, effect, batch, untrack (`src/signals.ts`)
- [x] Fine-grained DOM rendering bound to signals, no virtual DOM (`src/dom.ts`)
- [x] Components: functions that run once, with lifecycle and cleanup
- [x] Lists and conditionals (`each`, `when`) with targeted updates
- [~] Small demo app (`examples/todo`, `npm run dev`). Done; performance measurement still missing.

### Serious version
- [x] TypeScript first, strictest mode. `npm test` = type check + architecture check + tests.
- [x] Stores (`src/store.ts`): state can only change through declared actions.
      Enforced at compile time (no `set` outside an action) AND at run time (a write outside an action throws).
- [x] Component contracts (`src/component.ts`): `reads` + `calls`. The view receives nothing else.
- [x] Contract report (`npm run contracts` → `CONTRACTS.md`): who reads what, who triggers what.
- [x] Type tests (`test/types.check.ts`): every guarantee has a line that MUST be rejected by the compiler.
- [x] Async tasks (`src/task.ts`): onStart → run → onSuccess / onError, automatic status,
      cancellation (AbortSignal), mandatory concurrency ("parallel" | "restart" | "ignore").
- [x] Journal (`src/journal.ts`): every action and task step, its arguments, and the state diff
      (+ added, ~ changed field by field, − removed). Nested calls marked ↳. Off by default.
- [x] Journal grouping: repeated calls of the same action on a simple value (typing) become one entry,
      `setDraft("Milk") ×4 in 0.6 s`, with start → end. Strict rule, documented at the top of `src/journal.ts`.
      Lists are never grouped. The console waits for a group to finish.
- [x] Store dependencies: `reads` / `calls` in `defineStore`, same as a component.
- [x] Component local state, short form: `local: { editing: false }`, then `local.editing.get()` / `.set(true)`
      in the view, as short as useState. Optional `actions: ({ local }) => ({...})` names a change of several values
      (called through `call.*`, one journal entry). Writing inside a reactive function is refused (it would loop).
      One instance = its own state (`TodoItem#3`), every change logged, listed in CONTRACTS.md.
- [x] Lifecycle and errors (`src/dom.ts`): `onMount` (runs once the node is in the document), `catchErrors`
      (fallback + retry, nearest boundary wins, errors also logged), `match` (exhaustive switch over a union).
- [x] Router (`src/router.ts`): `createRouter({ name, base, routes })` is a store (`state.route`, `actions.go`),
      typed from the patterns (`/tasks/:id`), `notFound` built in, `Link` with a real href, back / forward.
      Example: `navigation` and `pages` features, `TaskDetails` page. The dev server falls back to index.html.
- [x] JSX as the authoring syntax (`src/jsx-runtime.ts`): a way of writing `el()`, nothing more. Events `onClick`,
      `aria-*` / `data-*` / `role` direct, no `key`. `.tsx` runs in tests through `tools/tsx-register.ts`.
- [x] Schemas (`src/schema.ts`): one declaration validates in the browser and on the server, errors keyed by path.
- [x] Forms (`src/form.ts`): `defineForm({ schema, initial })`, `form.fields.x.bind()`, errors after blur or submit,
      server errors through `errorsOf`, journaled like local state.
- [x] Typed API + server (`src/api.ts`, `src/server.ts`): `defineApi` / `endpoint`, `connect` (browser and Node),
      `createServer` + `implement`, validation both ways, `ApiError` / `reject`, signed cookies, live events over SSE
      (`authorizeStream` keeps them private), static files with SPA fallback.
- [x] Testing utilities (`src/testing.ts`): render, role/text/label queries with helpful failures, `user` events
      that refuse what a person could not do, `settle()` for running tasks, `journalLines()`.
- [x] Dev server + build (`scripts/dev.ts`, `tools/dev/`, `tools/build.ts`): esbuild, reload keeping store state
      (`src/hmr.ts`), error overlay (types, architecture, bundle), production build with sizes.
- [x] Tracker (`examples/tracker`): the full-stack showcase, with a 5-minute tour in its README.
- [ ] Server rendering and data preloading (store snapshots, as the dev reload already does, are the starting point).
- [ ] Live stream status on the client (`client.connection`) and replay of events missed while disconnected.
- [ ] Dynamic style values (CSS custom properties through a typed prop) and `@keyframes` in `defineStyles`.
- [ ] Forms: arrays and nested objects; a way to rebuild a form when its source changes.
- [ ] Precise element types from JSX where it matters (focus, showModal) without casts.
- [x] Feature-based architecture (`src/feature.ts` + `tools/architecture.ts`, run by `npm test`):
      all code in `features/<name>/`, entered only through `index.ts`, explicit exports (private by default),
      exact `dependsOn`, no cycles, complete inventory, framework imported only through `src/index.ts`.
      Proven by a deliberately dirty app (`test/fixtures/arch-bad`) that breaks every rule.
- [x] Per-feature CSS (`src/styles.ts`): `defineStyles("<feature>", { ... })` in `features/<name>/styles.ts`.
      Prefixed classes (`todos-item`), typed CSS properties, `class` only accepts these classes (compile and
      run time), no `attrs.class`, no inline styles. The global stylesheet only holds tokens and tag styles.
      Shared look goes through a `ui` feature (Card, LinkButton, EmptyState), never through its classes.
- [x] Generator (`tools/generate.ts`): `npm run new:feature -- <name> [--store] [--component Name]...` creates
      index.ts, feature.ts, styles.ts, store.ts and components/, already in the inventory and exports.
      Never overwrites anything, then re-runs the checker. Tested: no violation, accepted by strict tsc.
- [x] The checker reads code through the compiler (`tools/source.ts`, TypeScript 6 API installed as
      `typescript-6`, because TS 7 has no stable API yet). Imports and calls to component / defineStore /
      defineStyles are resolved by symbol: aliases and namespaces hide nothing; comments and strings do not count.
      Rules `indirect-call` (const make = component) and `dynamic-import` (import(variable)).
      Only `.css` files are still read with regexes.
- [ ] When TS 7 ships a stable API: drop `typescript-6` and move `tools/source.ts` onto it.
- [x] Devtools are part of the framework (`src/devtools.ts`, a separate entry point so apps can leave them out):
      `JournalPanel` is self-contained (own styles, light and dark) and no longer lives in the example app.

## Decisions
- JSX is the only authoring syntax, and it compiles to `el()`: no virtual DOM, no re-render, no `key`.
- The server layer is a separate entry (`straightedge/server`), designed with the core: the client app never imports
  it (checked), and code shared by both lives in a `shared` folder that may only import `straightedge`.
- Store state must be JSON values: that is what lets the dev reload (and later server rendering) carry it.
- Explicit `get()` / `set()` rather than `count()`: a reviewer sees where state is read and where it is written.
- Closed element props: an unknown attribute is an error; free-form attributes go through `attrs`.
- An action never returns a value: no write access can leak out of a store.
- After an `await`, writing is impossible: async work goes through a task, whose synchronous steps
  (onStart, onSuccess, onError) are the only ones allowed to write. `run()` is read-only.
- `onError` and `concurrency` are mandatory: failure and concurrency are visible decisions.
- A cancelled or superseded run writes nothing, even if its response arrives later.
- A task takes at most one input (an object): signatures stay easy to read.
- Ids are created on the client (`crypto.randomUUID()`): optimistic inserts need no temporary id.
- Clean architecture is the only possible one: a violation fails `npm test`, with the file and the fix.
- A feature only exports what it owns: re-exporting another feature would hide a dependency.
- `main.ts` assembles, nothing else: no logic outside features.
- A declared but unused dependency is an error: the declared graph equals the real graph.
- Local state or store? Local if it concerns one instance and dies with it (an edit in progress, an open menu).
  Store if another component must see it, or if it must survive (a draft, a selection).
- Local state is written directly (`local.x.set()`), unlike store state: it concerns one instance, and every
  write is still an action in the journal. A component action only sees local state; no local tasks.
- The router is a store like any other: no hidden global, the URL is read and changed through contracts.
- CSS values are explicit strings (`"8px"`, not `8`): nothing is added behind your back.
- Another feature's classes are never reused: reuse its component instead (`ui` feature).
- The example's fake server answers in 300 ms; add `?latency=0` or `?latency=2000` to the URL to change it.
