// JSX for Straightedge: a way of writing el(), nothing more.
//
//   <button class={styles.primary} disabled={() => busy.get()} onClick={() => call.save()}>
//     Save {() => count.get()}
//   </button>
//
// is exactly
//
//   el("button", { class: styles.primary, disabled: () => busy.get(), on: { click: () => call.save() } },
//     "Save ", () => count.get())
//
// Same rules as el(): views run once, a function is a reactive binding, props are closed and typed per tag.
// The JSX-only rules, all mechanical:
//   - events are on + the DOM event name with a capital: onClick, onInput, onKeydown, onDblclick, onFocusout;
//   - aria-*, data-* and role are written directly; any other free-form attribute still goes through attrs;
//   - <Card title="Tasks">...</Card> calls Card({ title: "Tasks", children: ... });
//   - there is no key: lists go through each(), which takes its own key function.
// The compiler turns JSX into calls to jsx() below (tsconfig: "jsx": "react-jsx", "jsxImportSource": "straightedge").

import { el, toNode } from "./dom.ts";
import type { AttributeValue, Child, Props, Reactive, TagName } from "./dom.ts";

type EventProps<K extends TagName> = {
  readonly [E in keyof HTMLElementEventMap as `on${Capitalize<E & string>}`]?: (
    event: HTMLElementEventMap[E] & { readonly currentTarget: HTMLElementTagNameMap[K] }
  ) => void;
};

type DirectAttributes = {
  readonly [name: `aria-${string}`]: Reactive<AttributeValue>;
  readonly [name: `data-${string}`]: Reactive<AttributeValue>;
  readonly role?: Reactive<string>;
};

/** The props of a tag in JSX: those of el(), with events as onX and aria-* / data-* / role written directly. */
export type IntrinsicProps<K extends TagName> = Omit<Props<K>, "on"> & EventProps<K> & DirectAttributes & { readonly children?: Child };

export declare namespace JSX {
  type Element = Node;
  type IntrinsicElements = { readonly [K in TagName]: IntrinsicProps<K> };
  interface ElementChildrenAttribute {
    children: unknown;
  }
  // Components are plain functions of their props: no class components, no key.
  interface IntrinsicAttributes {}
}

/** <>...</>: several nodes without a wrapper. */
export function Fragment(props: { readonly children?: Child }): Node {
  return toNode(props.children);
}

type AnyProps = Readonly<Record<string, unknown>> & { readonly children?: Child };

export function jsx(type: string | ((props: AnyProps) => Node), props: AnyProps, key?: unknown): Node {
  if (key !== undefined) {
    throw new Error(
      "[straightedge] JSX key: not used. Fix: remove key; lists go through each(list, { key, render }), which takes its own key."
    );
  }
  if (typeof type === "function") return type(props);
  if (typeof type !== "string") {
    throw new Error(`[straightedge] JSX: <${String(type)}> is neither a tag name nor a component function.`);
  }

  const elProps: Record<string, unknown> = {};
  const on: Record<string, unknown> = {};
  const attrs: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(props)) {
    if (name === "children") continue;
    if (name === "on") {
      throw new Error(`[straightedge] <${type} on={...}>: in JSX, events are props. Fix: onClick={...}, onInput={...}.`);
    }
    if (/^on[A-Z]/.test(name)) on[name.slice(2).toLowerCase()] = value;
    else if (name.startsWith("aria-") || name.startsWith("data-") || name === "role") attrs[name] = value;
    else if (name === "attrs") Object.assign(attrs, value as object);
    else elProps[name] = value;
  }
  if (Object.keys(on).length > 0) elProps["on"] = on;
  if (Object.keys(attrs).length > 0) elProps["attrs"] = attrs;
  // Cast: el() checks every prop at run time; the static check was done on IntrinsicProps.
  return el(type as TagName, elProps as Props<TagName>, props.children);
}

/** Several static children: same thing for Straightedge. */
export const jsxs = jsx;
