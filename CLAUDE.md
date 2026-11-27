# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Straightedge is a TypeScript UI framework designed for code **written by an AI and reviewed by a human**:
explicit over concise, no implicit magic, errors caught as early as possible (compile > test > run), and every
error message gives the cause **and** the fix. The vision, milestones and decisions live in `ROADMAP.md`: read it
before any design change, and update it afterwards. Everything in the repo is in English (open source).

## Commands

```sh
npm test                 # tsc --noEmit + checker (todo + tracker) + all tests (.ts and .tsx)
npm run typecheck        # types only
npm run check            # architecture checker on examples/todo
npm run check:tracker    # checker on examples/tracker/client (--shared examples/tracker/shared)
npm run contracts        # regenerates CONTRACTS.md (generated file, never edit it by hand)
npm run dev              # esbuild dev server, todo example on http://localhost:5180/
npm run tracker:dev      # Tracker: API server on 5190 + dev server on 5180 (proxy /api); --reset reseeds
npm run tracker          # Tracker in production: build the client, the API server serves it on 5190
npm run build:app -- <appDir> [--out dir] [--shared dir]      # production build into dist-app/<name>
node scripts/preview.ts dist-app/<name>                        # serve a production build
npm run new:feature -- <name> [--store] [--component Name]...   # conforming feature skeleton (.tsx components)
node --import ./tools/tsx-register.ts --test test/jsx.test.tsx               # a single test file (.ts or .tsx)
node --import ./tools/tsx-register.ts --test --test-name-pattern="group" test/journal.test.ts   # a single test
```

- Node 24 runs `.ts` files directly (type stripping): hence `erasableSyntaxOnly` (no `enum`, runtime `namespace` or
  parameter properties) and relative imports **with** the `.ts` extension. `.tsx` needs the esbuild loader
  (`--import ./tools/tsx-register.ts`; `tools/architecture.ts` registers it itself).
- Apps import the framework as `"straightedge"` (package self-reference, see `exports` in package.json), plus
  `"straightedge/devtools"`, `"straightedge/testing"` (tests) and `"straightedge/server"` (server code only).
- The dev server (`scripts/dev.ts`, `tools/dev/`) bundles in memory with esbuild, serves the app at `/` with an
  index.html fallback, proxies `--proxy /api=http://…`, runs tsc --watch and the checker (overlay in the page), and
  on a change reloads the page **keeping every store's state** (`src/hmr.ts`; store state must be JSON values).
- TypeScript 7 (native, written in Go) compiles the project; `bin/tsc` is resolved through
  `typescript/package.json` (see `tools/dev/checks.ts`). TS 7 has no stable JS API, so code analysis
  (`tools/source.ts`) uses TypeScript 6, installed under the alias `typescript-6`.
- Stopping a dev server from a parent process can leave node / tsc children running (Windows): kill them by PID.
- The todo example's fake server answers in 300 ms; `?latency=0` or `?latency=2000` in the URL changes it.

## Architecture

### The framework (`src/`)

Public entry points: `src/index.ts` ("straightedge"), `src/devtools.ts` (the live `JournalPanel`, kept out of the
main entry so apps that do not import it do not ship it; self-contained), `src/testing.ts`, `src/server.ts` (Node
only), `src/jsx-runtime.ts` / `jsx-dev-runtime.ts` (used by the compiler). Everything else is internal.

- `signals.ts`: fine-grained reactivity (signal / computed / effect, CHECK/DIRTY propagation, `batch`, `untrack`,
  scopes with `onCleanup`, a parent chain used to route errors to `catchErrors`). Everything else is built on it.
- `dom.ts`: `el` / `when` / `each` / `match` / `mount` / `onMount` / `catchErrors`, no virtual DOM. A function passed
  as a value is a reactive binding. Closed props typed per tag; free-form attributes in `attrs`; `class` only accepts
  classes from `defineStyles`. `jsx-runtime.ts` maps JSX onto `el()` (onX events, aria-/data-/role direct, no key).
- `contract.ts`: store references are **opaque** (`StateRef` / `ActionRef`, opened by `unique symbol`s).
  A component or store only reads/triggers what it declares in `reads` / `calls` (`openContract`).
- `state.ts` + `action.ts`: the write guard. Writes are accepted only during `runAction` (actions, synchronous task
  steps). `local-write.ts` holds the shared rule for component local state and forms: refused inside a reactive
  function, part of the running action, else its own journaled action.
- `store.ts` (`defineStore`), `task.ts` (async: `onStart → run → onSuccess / onError`, `run` is read-only with an
  `AbortSignal`, `concurrency` and `onError` mandatory; a registry of running runs feeds `settle()`),
  `component.ts` (contract + per-instance `local` state, named `Component#N`), `feature.ts` (`defineFeature`).
- `router.ts` (`createRouter`): a store (`state.route`, `actions.go`) plus `href` and `Link`.
- `schema.ts`: validation shared by browser and server. `form.ts` (`defineForm`) builds on it.
- `api.ts` (`defineApi`, `endpoint`, `connect`, `ApiError`, `errorsOf`; browser + Node) and `server.ts`
  (`createServer`, `implement`, cookies, SSE live events, static files).
- `journal.ts`: one entry per action / task step with the state diff; strict grouping of repeated calls on simple
  values; off by default. `styles.ts`: `defineStyles(scope, rules)`, one declaration per scope per process (in
  tests, give every `defineStyles` a unique scope).

Typing is a tested guarantee: `test/types*.check.ts(x)` are never executed, and every `@ts-expect-error` line
**must** be rejected by the compiler. Every new type guarantee adds its line there. Guarantees are duplicated at run
time for untyped code.

### Apps

`examples/todo` is the small reference, `examples/tracker` the full-stack one (`shared/` schemas + api, `server/`,
`client/`; tour in its README). In a client app, `main.tsx` assembles and holds no logic; everything else lives in
`features/<name>/` with `index.ts` (the only entry point), `feature.ts`, `styles.ts`, and private stores and
components. Shared look goes through components (the `ui` feature), never through another feature's classes.

### The architecture checker (`tools/architecture.ts`)

Run by `npm test`, by the dev server and before a production build. It reads code through the compiler
(`tools/source.ts`: imports and factory calls resolved by symbol), then loads each feature through its `index.ts`
to compare declared and real dependencies, and the inventory. Option `shared`: folders outside the app that
features may import, which may themselves import only other shared files and `"straightedge"`. The rules are
listed at the top of the file.

Adding or changing a rule requires updating the deliberately dirty app `test/fixtures/arch-bad` (one case per
rule) plus the exact list of expected violations and the rule count in `test/architecture.test.ts`. Cycles are
tested separately (`test/fixtures/arch-cycle`).

## Known pitfalls

- Some files use CRLF line endings: an edit script that searches for text must normalize `\r\n` first.
- Do not write regexes containing `\b` or `\\` inside a heredoc or `node -e`: escapes have been corrupted before
  (0x08 bytes). Use the edit tool or a script file.
- In tests, never pass a DOM element to `assert.equal` / `deepEqual`: a failing assertion inspects happy-dom's
  whole object graph (~12 s, then "Array buffer allocation failed"). Compare `textContent`, or `assert.ok(x === null)`.
- `straightedge/testing` installs the DOM when imported: import it first in a test file.
- JSX expressions are typed `Node`: an element-specific call (`focus()`, `showModal()`) needs a commented cast.
- `test/generate.test.ts` generates into `.tmp/generate-test/` (git-ignored, deleted at the end of the test).
