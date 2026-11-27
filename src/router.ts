// Router: the URL is state, like any other.
//
//   export const router = createRouter({
//     name: "router",
//     base: "/examples/todo",
//     routes: { list: "/", task: "/tasks/:id" },
//   });
//
// The router is a store. Components and stores use it through their contract, as usual:
//   reads: { route: router.state.route }      → { name: "task", params: { id: "3" } }
//   calls: { go: router.actions.go }          → call.go({ name: "task", params: { id: "3" } })
// Plus:
//   router.Link({ to, children })             → an <a> with the real href (open in a new tab works),
//                                               a plain click navigates without reloading
//   router.href(to)                           → the URL of a route, as a string
//   back / forward                            → followed from creation (router.stop() ends it, for tests)
//
// Everything is typed from the patterns: a route name or a parameter that does not exist is a compile
// error. A URL that matches no route gives { name: "notFound", params: { path } }, so match() forces the
// app to handle it.
// Patterns are plain segments and ":param" segments. Parameters are strings: convert them where they are used.

import { el } from "./dom.ts";
import type { Child } from "./dom.ts";
import type { ClassList } from "./styles.ts";
import type { Reactive } from "./dom.ts";
import { defineStore, CALL } from "./store.ts";
import type { Store } from "./store.ts";
import { component } from "./component.ts";
import type { Component } from "./component.ts";

type Empty = Record<never, never>;

// "/tasks/:id/notes/:note" → "id" | "note"
type ParamNames<Path extends string> = Path extends `${string}:${infer Param}/${infer Rest}`
  ? Param | ParamNames<`/${Rest}`>
  : Path extends `${string}:${infer Param}`
    ? Param
    : never;

export type ParamsOf<Path extends string> = { readonly [K in ParamNames<Path>]: string };

type RouteTable = Record<string, string>;

/** The current route: one case per declared route, plus notFound. */
export type RouteOf<T extends RouteTable> =
  | { readonly [N in keyof T & string]: { readonly name: N; readonly params: ParamsOf<T[N]> } }[keyof T & string]
  | { readonly name: "notFound"; readonly params: { readonly path: string } };

/** Where to go: a declared route, with its parameters (none to give for a route without any). */
export type RouteTarget<T extends RouteTable> = {
  readonly [N in keyof T & string]: [ParamNames<T[N]>] extends [never]
    ? { readonly name: N; readonly params?: Empty }
    : { readonly name: N; readonly params: ParamsOf<T[N]> };
}[keyof T & string];

export interface RouterOptions<T extends RouteTable> {
  /** Store name, used in the journal and errors. */
  readonly name: string;
  /** The path the app is served under ("/" by default), e.g. "/examples/todo". */
  readonly base?: string;
  /** One pattern per route name: { list: "/", task: "/tasks/:id" }. "notFound" is reserved. */
  readonly routes: T;
}

export interface LinkProps<T extends RouteTable> {
  readonly to: RouteTarget<T>;
  readonly children: Child;
  readonly class?: Reactive<ClassList>;
}

type RouterStore<T extends RouteTable> = Store<
  { route: RouteOf<T> },
  Empty,
  { go(to: RouteTarget<T>): void; sync(): void },
  Empty
>;

export type Router<T extends RouteTable> = RouterStore<T> & {
  readonly href: (to: RouteTarget<T>) => string;
  /** Stops following back / forward. An app never needs it (the router lives as long as the page): tests do. */
  readonly stop: () => void;
  readonly Link: Component<LinkProps<T>, HTMLAnchorElement>;
};

interface CompiledRoute {
  readonly name: string;
  readonly segments: readonly string[];
}

export function createRouter<const T extends RouteTable>(options: RouterOptions<T>): Router<T> {
  const { name } = options;
  const base = normalizeBase(options.base ?? "/");
  const compiled = compileRoutes(name, options.routes);

  const href = (to: RouteTarget<T>): string => {
    const route = compiled.find((candidate) => candidate.name === to.name);
    if (route === undefined) {
      throw new Error(`[straightedge] ${name}: unknown route "${to.name}". Fix: declare it in routes.`);
    }
    const params: Readonly<Record<string, string>> = to.params ?? {};
    const path = route.segments
      .map((segment) => {
        if (!segment.startsWith(":")) return segment;
        const value = params[segment.slice(1)];
        if (value === undefined || value === "") {
          throw new Error(
            `[straightedge] ${name}: route "${to.name}" needs the parameter "${segment.slice(1)}". ` +
              `Fix: go({ name: "${to.name}", params: { ${segment.slice(1)}: ... } }).`
          );
        }
        return encodeURIComponent(value);
      })
      .join("/");
    return `${base}/${path}`;
  };

  const parse = (pathname: string): RouteOf<T> => {
    const inside = pathname === base || pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : null;
    if (inside !== null) {
      const parts = inside.split("/").filter((part) => part !== "");
      for (const route of compiled) {
        const params = matchSegments(route.segments, parts);
        if (params !== null) return { name: route.name, params } as RouteOf<T>;
      }
    }
    return { name: "notFound", params: { path: pathname } } as RouteOf<T>;
  };

  const currentPath = (): string => globalThis.location?.pathname ?? `${base}/`;

  const store: RouterStore<T> = defineStore({
    name,
    state: { route: parse(currentPath()) },
    actions: ({ state }) => ({
      /** Navigates: adds a history entry and changes the route. */
      go(to: RouteTarget<T>) {
        const url = href(to);
        if (url !== currentPath()) globalThis.history?.pushState(null, "", url);
        state.route.set(parse(url));
      },
      /** Reads the route from the address bar (after back / forward). */
      sync() {
        state.route.set(parse(currentPath()));
      },
    }),
  });

  // The store's own action, opened here because the router owns it (like a component opens its calls).
  const sync = store.actions.sync[CALL];
  const onPopState = (): void => sync();
  globalThis.addEventListener?.("popstate", onPopState);
  const stop = (): void => globalThis.removeEventListener?.("popstate", onPopState);

  const Link = component({
    name: `${name}.Link`,
    reads: { route: store.state.route },
    calls: { go: store.actions.go },
    view: ({ read, call }, props: LinkProps<T>) => {
      const url = href(props.to);
      return el(
        "a",
        {
          href: url,
          ...(props.class === undefined ? {} : { class: props.class }),
          attrs: { "aria-current": () => (isCurrent(read.route.get(), url) ? "page" : null) },
          on: {
            click: (event) => {
              // Ctrl/Cmd/Shift-click or middle click: let the browser open a new tab or window.
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              call.go(props.to);
            },
          },
        },
        props.children
      );
    },
  });

  // The current page's link gets aria-current="page" (style it with a [aria-current] rule, or a class).
  function isCurrent(route: RouteOf<T>, url: string): boolean {
    return route.name !== "notFound" && href(route as unknown as RouteTarget<T>) === url;
  }

  return Object.assign(store, { href, stop, Link });
}

function normalizeBase(base: string): string {
  const trimmed = base.replace(/\/+$/, "");
  if (trimmed !== "" && !trimmed.startsWith("/")) {
    throw new Error(`[straightedge] createRouter(): base "${base}" must start with "/". Fix: base: "/${trimmed}".`);
  }
  return trimmed;
}

function compileRoutes(name: string, routes: RouteTable): CompiledRoute[] {
  return Object.entries(routes).map(([routeName, pattern]) => {
    if (routeName === "notFound") {
      throw new Error(
        `[straightedge] ${name}: "notFound" is reserved (the route of URLs that match nothing). ` +
          "Fix: give this route another name."
      );
    }
    if (!pattern.startsWith("/")) {
      throw new Error(`[straightedge] ${name}: the pattern of "${routeName}" must start with "/". Fix: "/${pattern}".`);
    }
    return { name: routeName, segments: pattern.split("/").filter((part) => part !== "") };
  });
}

function matchSegments(segments: readonly string[], parts: readonly string[]): Record<string, string> | null {
  if (segments.length !== parts.length) return null;
  const params: Record<string, string> = {};
  for (const [index, segment] of segments.entries()) {
    const part = parts[index] ?? "";
    if (segment.startsWith(":")) {
      // A malformed escape (%E0) cannot be decoded: the URL matches no route, so it ends on notFound.
      const decoded = safeDecode(part);
      if (decoded === null) return null;
      params[segment.slice(1)] = decoded;
    } else if (segment !== part) return null;
  }
  return params;
}

function safeDecode(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}
