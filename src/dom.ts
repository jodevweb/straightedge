// Straightedge's DOM rendering: no virtual DOM.
//
// Each reactive value is bound directly to the node that displays it.
// When a signal changes, only that node is touched. A component never reruns:
// it is called once, builds nodes and binds them to signals.
//
// The one rule to remember when reviewing Straightedge code:
//   a FUNCTION passed as a value = a reactive binding;
//   any other value = set once and for all.

import { effect, computed, signal, untrack, batch, createScope, onCleanup, hasScope } from "./signals.ts";
import type { ReadonlySignal } from "./signals.ts";
import { resolveClassList } from "./styles.ts";
import type { ClassList } from "./styles.ts";

// --- Types -------------------------------------------------------------------

/** A fixed value, or a function that computes it (reactive binding). */
export type Reactive<T> = T | (() => T);

export type TagName = keyof HTMLElementTagNameMap;
export type AttributeValue = string | number | boolean | null | undefined;
export type Text = string | number;

/** An element child. A child function may only return text: for elements, see when() and each(). */
export type Child = Node | Text | boolean | null | undefined | (() => Text | null | undefined) | readonly Child[];

/** Events, typed per tag: event.currentTarget is the exact element (e.g. HTMLInputElement). */
export type EventHandlers<K extends TagName> = {
  readonly [E in keyof HTMLElementEventMap]?: (
    event: HTMLElementEventMap[E] & { readonly currentTarget: HTMLElementTagNameMap[K] }
  ) => void;
};

interface BaseProps<K extends TagName> {
  readonly id?: Reactive<string>;
  /** Only classes from defineStyles (see src/styles.ts). */
  readonly class?: Reactive<ClassList>;
  readonly title?: Reactive<string>;
  readonly hidden?: Reactive<boolean>;
  /**
   * Any other attribute, declared explicitly: { "aria-label": "Close" }.
   * Neither class nor style: that would bypass the declared styles.
   */
  readonly attrs?: Readonly<Record<string, Reactive<AttributeValue>>> & { readonly class?: never; readonly style?: never };
  readonly on?: EventHandlers<K>;
}

interface FormControlProps {
  readonly type?: Reactive<string>;
  readonly name?: Reactive<string>;
  readonly placeholder?: Reactive<string>;
  readonly disabled?: Reactive<boolean>;
  readonly value?: Reactive<string>;
  readonly checked?: Reactive<boolean>;
}

interface LinkProps {
  readonly href?: Reactive<string>;
  readonly target?: Reactive<string>;
}

interface LabelProps {
  readonly for?: Reactive<string>;
}

interface FormProps {
  /** Turns off the browser's own validation bubbles: forms validate with their schema (see src/form.ts). */
  readonly novalidate?: boolean;
}

type NoProps = Record<never, never>;
type FormTag = "input" | "textarea" | "select" | "button" | "option";

/** The props a tag accepts. An unknown name is a compile error. */
export type Props<K extends TagName> = BaseProps<K> &
  (K extends FormTag ? FormControlProps : NoProps) &
  (K extends "a" ? LinkProps : NoProps) &
  (K extends "label" ? LabelProps : NoProps) &
  (K extends "form" ? FormProps : NoProps);

const KNOWN_PROPS = new Set([
  "id", "class", "title", "hidden", "attrs", "on",
  "type", "name", "placeholder", "disabled", "value", "checked",
  "href", "target", "for", "novalidate",
]);
const DOM_PROPERTIES = new Set(["value", "checked"]); // set as a DOM property, not as an attribute

// --- el: create an element ---------------------------------------------------
//
//   el("button", { class: styles.primary, on: { click: increment } }, "Clicks: ", () => count.get())

export function el<K extends TagName>(tag: K, props?: Props<K>, ...children: Child[]): HTMLElementTagNameMap[K] {
  if (typeof tag !== "string") {
    throw new Error(
      `[straightedge] el() expects a tag name (e.g. "div"), got ${typeof tag}. ` +
        "Fix: for a component, just call the function: MyComponent(props)."
    );
  }
  const element = document.createElement(tag);
  const entries = Object.entries(props ?? {});
  for (const [key, value] of entries) {
    if (!DOM_PROPERTIES.has(key)) applyProp(element, tag, key, value);
  }
  appendChildren(element, children);
  // value / checked after the children: a <select> can only take a value once its <option>s exist.
  for (const [key, value] of entries) {
    if (DOM_PROPERTIES.has(key)) applyProp(element, tag, key, value);
  }
  return element;
}

function applyProp(element: HTMLElement, tag: string, key: string, value: unknown): void {
  if (key === "on") {
    for (const [eventName, handler] of Object.entries(value as Record<string, unknown>)) {
      if (typeof handler !== "function") {
        throw new Error(`[straightedge] on.${eventName} on <${tag}> must be a function, got ${typeof handler}.`);
      }
      element.addEventListener(eventName, handler as EventListener);
    }
    return;
  }
  if (key === "attrs") {
    for (const [name, attrValue] of Object.entries(value as Record<string, unknown>)) {
      if (name === "class" || name === "style") {
        throw new Error(
          `[straightedge] attrs.${name} on <${tag}>: not allowed. ` +
            "Fix: declare the style in the feature's styles.ts and pass the class to `class`."
        );
      }
      bind(element, name, attrValue);
    }
    return;
  }
  if (!KNOWN_PROPS.has(key)) throw unknownPropError(tag, key);
  bind(element, key, value);
}

function unknownPropError(tag: string, key: string): Error {
  if (/^on[A-Z]/.test(key)) {
    const eventName = key.slice(2).toLowerCase();
    return new Error(
      `[straightedge] Prop "${key}" on <${tag}>: events are declared in "on". ` +
        `Fix: { on: { ${eventName}: ... } }.`
    );
  }
  if (key === "className") {
    return new Error(`[straightedge] Prop "className" on <${tag}>. Fix: use "class".`);
  }
  return new Error(
    `[straightedge] Unknown prop "${key}" on <${tag}>. ` +
      `Fix: for a free-form attribute, pass it in attrs: { attrs: { "${key}": ... } }.`
  );
}

function bind(element: HTMLElement, key: string, value: unknown): void {
  if (typeof value === "function") {
    const read = value as () => unknown;
    effect(() => setProp(element, key, read()), { name: `<${element.tagName.toLowerCase()}>.${key}` });
  } else {
    setProp(element, key, value);
  }
}

function setProp(element: HTMLElement, key: string, value: unknown): void {
  if (key === "class") {
    const text = resolveClassList(value, element.tagName.toLowerCase());
    if (text === "") element.removeAttribute("class");
    else element.setAttribute("class", text);
  } else if (DOM_PROPERTIES.has(key)) {
    (element as unknown as Record<string, unknown>)[key] = value;
  } else if (value === false || value === null || value === undefined) {
    element.removeAttribute(key);
  } else if (value === true) {
    element.setAttribute(key, "");
  } else {
    element.setAttribute(key, String(value));
  }
}

// --- Children ----------------------------------------------------------------

function appendChildren(parent: Node, children: readonly Child[]): void {
  for (const child of children) appendChild(parent, child);
}

function appendChild(parent: Node, child: Child): void {
  if (child === null || child === undefined || typeof child === "boolean") return;
  if (Array.isArray(child)) return appendChildren(parent, child);
  if (child instanceof Node) {
    parent.appendChild(child);
    return;
  }
  if (typeof child === "function") {
    parent.appendChild(reactiveText(child));
    return;
  }
  parent.appendChild(document.createTextNode(String(child)));
}

/** A text node bound to a function: only its content is updated. */
function reactiveText(fn: () => unknown): globalThis.Text {
  const node = document.createTextNode("");
  effect(() => {
    const value = fn();
    if (value instanceof Node || Array.isArray(value)) {
      throw new Error(
        "[straightedge] A child function must return text or a number, not elements. " +
          "Fix: to show elements based on a condition, use when(); for a list, each()."
      );
    }
    node.data = value === null || value === undefined ? "" : String(value);
  });
  return node;
}

/** Turns a render result into a single insertable node. */
/** Internal (used by the JSX runtime): any child as one node. */
export function toNode(value: Child): Node {
  if (value instanceof Node) return value;
  const fragment = document.createDocumentFragment();
  appendChild(fragment, value);
  return fragment;
}

/** Removes every node between two markers (exclusive). */
function clearBetween(start: Node, end: Node): void {
  while (start.nextSibling !== null && start.nextSibling !== end) {
    start.nextSibling.remove();
  }
}

function markers(label: string): { start: Comment; end: Comment; fragment: DocumentFragment } {
  const start = document.createComment(label);
  const end = document.createComment(`/${label}`);
  const fragment = document.createDocumentFragment();
  fragment.append(start, end);
  return { start, end, fragment };
}

function parentOf(marker: Node): Node {
  const parent = marker.parentNode;
  if (parent === null) throw new Error("[straightedge] Marker detached from the document: internal Straightedge bug.");
  return parent;
}

function cleanupWithScope(fn: () => void): void {
  if (hasScope()) onCleanup(fn); // outside mount(): nothing to clean up automatically
}

// --- when: conditional rendering ---------------------------------------------
//
//   when(() => todos.get().length === 0, () => el("p", {}, "Nothing to do"), () => List())
//
// The branch is rebuilt only when the condition flips from true to false (or back).

export function when(
  condition: () => boolean,
  renderThen: () => Child,
  renderElse: (() => Child) | null = null
): DocumentFragment {
  const { start, end, fragment } = markers("when");
  const isTrue = computed(() => Boolean(condition()), { name: "when.condition" });
  let disposeBranch: (() => void) | null = null;

  effect(
    () => {
      const value = isTrue.get();
      untrack(() => {
        disposeBranch?.();
        disposeBranch = null;
        clearBetween(start, end);
        const render = value ? renderThen : renderElse;
        if (render === null) return;
        const branch = createScope(() => toNode(render()));
        disposeBranch = branch.dispose;
        parentOf(end).insertBefore(branch.result, end);
        runMounts(end);
      });
    },
    { name: "when" }
  );
  cleanupWithScope(() => disposeBranch?.());
  return fragment;
}

// --- each: keyed list --------------------------------------------------------
//
//   each(() => todos.get(), {
//     key: (todo) => todo.id,
//     render: (todo) => el("li", {}, () => todo.get().title),
//   })
//
// Each row is created only once per key. If the object for a key changes,
// the row is not recreated: its signal receives the new value.

export interface EachOptions<T> {
  /** Stable, unique identifier of each item (often an id). */
  readonly key: (item: T) => string | number;
  /** Builds the row for an item. Called only once per key. */
  readonly render: (item: ReadonlySignal<T>) => Node;
}

interface Row<T> {
  readonly node: Element;
  readonly item: { set(value: T): void };
  readonly dispose: () => void;
}

export function each<T>(list: () => readonly T[], { key, render }: EachOptions<T>): DocumentFragment {
  if (typeof key !== "function" || typeof render !== "function") {
    throw new Error(
      "[straightedge] each(list, { key, render }): key and render must be functions. " +
        "Example: each(() => items.get(), { key: (item) => item.id, render: (item) => el(...) })."
    );
  }
  const { start, end, fragment } = markers("each");
  let rows = new Map<string | number, Row<T>>();

  effect(
    () => {
      const items = list();
      if (!Array.isArray(items)) throw new Error(`[straightedge] each() expects an array, got ${typeof items}.`);
      untrack(() => {
        const nextRows = new Map<string | number, Row<T>>();
        for (const item of items) {
          const itemKey = key(item);
          if (nextRows.has(itemKey)) {
            throw new Error(
              `[straightedge] each(): the key ${JSON.stringify(itemKey)} appears twice. ` +
                "Fix: every item must have a unique key (often an id)."
            );
          }
          const existing = rows.get(itemKey);
          if (existing === undefined) {
            nextRows.set(itemKey, createRow(item, itemKey, render));
          } else {
            existing.item.set(item);
            nextRows.set(itemKey, existing);
          }
        }

        // Remove the rows that are gone.
        for (const [oldKey, row] of rows) {
          if (!nextRows.has(oldKey)) {
            row.dispose();
            row.node.remove();
          }
        }

        // Put the rows in order, moving only the ones that are out of place.
        const parent = parentOf(end);
        let cursor = start.nextSibling;
        for (const row of nextRows.values()) {
          if (row.node === cursor) cursor = cursor.nextSibling;
          else parent.insertBefore(row.node, cursor);
        }
        rows = nextRows;
        runMounts(end);
      });
    },
    { name: "each" }
  );
  cleanupWithScope(() => {
    for (const row of rows.values()) row.dispose();
  });
  return fragment;
}

function createRow<T>(item: T, itemKey: string | number, render: EachOptions<T>["render"]): Row<T> {
  const itemSignal = signal(item, { name: `each.item(${String(itemKey)})` });
  const created = createScope(() => render(itemSignal));
  if (!(created.result instanceof Element)) {
    throw new Error(
      '[straightedge] each() render must return a single element (e.g. el("li", ...)). ' +
        "Fix: wrap the content in an element."
    );
  }
  return { node: created.result, item: itemSignal, dispose: created.dispose };
}

// --- onMount: run code once the component is in the page -------------------
//
//   view: () => {
//     const input = el("input", {});
//     onMount(() => input.focus());   // input is now in the document
//     return input;
//   }
//
// A view builds its nodes before they are inserted, so focusing, measuring or scrolling must wait.
// The callbacks run right after the insertion that puts the component in the document, in creation order.

interface PendingMount {
  readonly fn: () => void;
  cancelled: boolean;
}
const pendingMounts: PendingMount[] = [];

export function onMount(fn: () => void): void {
  if (!hasScope()) {
    throw new Error(
      "[straightedge] onMount() called outside a component: nothing will ever insert it in the page. " +
        "Fix: call it inside a component's view (rendered through mount(), when(), each() or match())."
    );
  }
  const pending: PendingMount = { fn, cancelled: false };
  pendingMounts.push(pending);
  onCleanup(() => {
    pending.cancelled = true; // removed before being inserted: never run
  });
}

/** Called after every insertion: runs the waiting callbacks once the inserted nodes are in the document. */
function runMounts(anchor: Node): void {
  if (pendingMounts.length === 0 || !anchor.isConnected) return; // still being built: the outer insertion will run them
  for (const pending of pendingMounts.splice(0)) {
    if (!pending.cancelled) pending.fn();
  }
}

// --- catchErrors: show a fallback instead of breaking the page ---------------
//
//   catchErrors(
//     () => TaskDetails({ id }),
//     (error, retry) => el("p", {}, "Something went wrong. ", el("button", { on: { click: retry } }, "Retry"))
//   )
//
// Catches errors thrown while rendering the content, and later by its reactive updates.
// Errors in event handlers are not caught: they belong to the action that failed (see tasks' onError).
// Every caught error is also written to console.error, so nothing fails silently.

export function catchErrors(render: () => Child, fallback: (error: unknown, retry: () => void) => Child): DocumentFragment {
  const { start, end, fragment } = markers("catchErrors");
  const failure = signal<{ readonly error: unknown } | null>(null, { name: "catchErrors.failure" });
  const attempt = signal(0, { name: "catchErrors.attempt" });
  const retry = (): void =>
    batch(() => {
      failure.set(null);
      attempt.update((n) => n + 1);
    });
  const fail = (error: unknown): void => {
    console.error("[straightedge] catchErrors() caught an error:", error);
    failure.set({ error });
  };
  let disposeBranch: (() => void) | null = null;

  effect(
    () => {
      const current = failure.get();
      attempt.get();
      untrack(() => {
        disposeBranch?.();
        disposeBranch = null;
        clearBetween(start, end);
        let branch: { result: Node; dispose: () => void };
        if (current === null) {
          const attemptRender = createScope(
            (dispose): Node | { readonly error: unknown } => {
              try {
                return toNode(render());
              } catch (error) {
                dispose(); // drop whatever was created before the error
                return { error };
              }
            },
            { onError: fail }
          );
          const result = attemptRender.result;
          if (result instanceof Node) {
            branch = { result, dispose: attemptRender.dispose };
          } else {
            console.error("[straightedge] catchErrors() caught an error:", result.error);
            branch = createScope(() => toNode(fallback(result.error, retry)));
          }
        } else {
          branch = createScope(() => toNode(fallback(current.error, retry)));
        }
        disposeBranch = branch.dispose;
        parentOf(end).insertBefore(branch.result, end);
        runMounts(end);
      });
    },
    { name: "catchErrors" }
  );
  cleanupWithScope(() => disposeBranch?.());
  return fragment;
}

// --- match: one branch per case of a union -----------------------------------
//
//   match(() => read.route.get(), "name", {
//     list: () => TaskList(),
//     task: (route) => TaskDetails({ id: route.params.id }),
//     notFound: (route) => NotFound({ path: route.params.path }),
//   })
//
// Every case must be handled (checked by TypeScript). The branch is rebuilt when the value changes
// (compared as JSON: the key, or any field, e.g. a route parameter).

export function match<V extends object, K extends keyof V & string>(
  value: () => V,
  key: K,
  cases: { readonly [C in V[K] & (string | number)]: (value: Extract<V, Record<K, C>>) => Child }
): DocumentFragment {
  const { start, end, fragment } = markers(`match.${key}`);
  const identity = computed(() => JSON.stringify(value()), { name: `match.${key}` });
  let disposeBranch: (() => void) | null = null;

  effect(
    () => {
      identity.get();
      untrack(() => {
        disposeBranch?.();
        disposeBranch = null;
        clearBetween(start, end);
        const current = value();
        const caseName = current[key];
        const render = (cases as Record<string, ((value: V) => Child) | undefined>)[String(caseName)];
        if (render === undefined) {
          throw new Error(
            `[straightedge] match(): no case for ${key} = ${JSON.stringify(caseName)}. ` +
              `Fix: add a "${String(caseName)}" case.`
          );
        }
        const branch = createScope(() => toNode(render(current)));
        disposeBranch = branch.dispose;
        parentOf(end).insertBefore(branch.result, end);
        runMounts(end);
      });
    },
    { name: `match.${key}` }
  );
  cleanupWithScope(() => disposeBranch?.());
  return fragment;
}

// --- mount: attach an app to the page ----------------------------------------
//
//   const unmount = mount(document.getElementById("app"), App);

export function mount(target: Element | null, root: () => Child): () => void {
  if (!(target instanceof Element)) {
    throw new Error(
      "[straightedge] mount(): the target is not an element of the page. " +
        'Fix: check the id passed to document.getElementById(...), and that the script loads after the HTML (type="module").'
    );
  }
  const { result, dispose } = createScope(() => toNode(root()));
  const nodes = result instanceof DocumentFragment ? [...result.childNodes] : [result];
  target.appendChild(result);
  runMounts(target);

  return function unmount(): void {
    dispose();
    for (const node of nodes) node.parentNode?.removeChild(node);
  };
}
