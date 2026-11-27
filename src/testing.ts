// Straightedge testing: app tests that read like what a user does, and cannot be flaky by accident.
//
//   import { render, screen, user, settle, autoCleanup } from "straightedge/testing"; // FIRST import
//   import { TodoPage } from "../features/todos/index.ts";
//
//   autoCleanup(); // unmounts after each test, and fails a test that leaves a task running
//
//   test("adding a todo", async () => {
//     render(() => TodoPage());
//     await user.type(screen.getByLabel("New todo"), "Bread");
//     await user.press("Enter");                       // submits the form, like a browser
//     await settle();                                  // waits for the createTodo task to finish
//     assert.ok(screen.getByRole("listitem", { name: /Bread/ }));
//   });
//
// The rules a test follows (and the reasons):
//   - Importing this module installs a browser DOM (happy-dom) on globalThis. Import it before the app's
//     modules: a router created at import time reads `location` then. installDom({ url }) changes the URL.
//   - Queries find what a user sees: text, roles and accessible names, labels. Hidden elements
//     (hidden, aria-hidden="true", display: none) are never found. A failing get* lists what IS there.
//   - user.* does what a person does (focus, keys, input events, implicit form submission) and refuses
//     what a person cannot do (disabled, hidden or detached elements). It never waits for tasks.
//   - settle() waits until no Straightedge task is running. findBy* waits until the element appears.
//     Nothing here waits for a fixed time: a test never depends on how fast the machine is.
//   - Never pass an element to assert.equal / deepEqual (assert.equal(screen.queryByText("x"), null)):
//     when it fails, node:assert prints happy-dom's whole object graph, which takes seconds and ends in
//     "Array buffer allocation failed". Assert on what the user sees instead: textContent, value, checked,
//     or assert.ok(screen.queryByText("x") === null, "x should be gone").
//   - Not covered: timers started outside a task (debounce) are invisible to settle(), use findBy*;
//     node:test's mock.timers would freeze settle() and findBy*, which poll with real timers.

import { afterEach } from "node:test";
import { Window } from "happy-dom";
import { mount } from "./dom.ts";
import type { Child } from "./dom.ts";
import { runningTasks } from "./task.ts";
import { journal, formatEntry } from "./journal.ts";
import type { JournalEntry } from "./journal.ts";

// --- The DOM -----------------------------------------------------------------

/** The globals a browser app expects, copied from the happy-dom window. */
const WINDOW_GLOBALS = [
  "document", "navigator", "location", "history", "sessionStorage", "localStorage",
  "Node", "Element", "HTMLElement", "Text", "Comment", "DocumentFragment", "SVGElement",
  "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "HTMLOptionElement", "HTMLButtonElement",
  "HTMLFormElement", "HTMLAnchorElement", "HTMLLabelElement", "HTMLDialogElement", "HTMLHeadingElement",
  "Event", "CustomEvent", "UIEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "InputEvent", "SubmitEvent",
  "FocusEvent", "PopStateEvent", "MutationObserver", "getComputedStyle",
  "requestAnimationFrame", "cancelAnimationFrame",
] as const;

let installed: Window | null = null;

/**
 * Installs a browser DOM (happy-dom) on globalThis: window, document, the element and event classes,
 * location, history, storages, getComputedStyle, requestAnimationFrame. Idempotent: always the same
 * window. Called once when this module is imported; call it again with { url } to change the address.
 */
export function installDom(options: { readonly url?: string } = {}): Window {
  if (installed === null) {
    installed = new Window({ url: options.url ?? "http://localhost/" });
    const window = installed;
    const values: Record<string, unknown> = { window };
    for (const name of WINDOW_GLOBALS) {
      const value = (window as unknown as Record<string, unknown>)[name];
      values[name] = typeof value === "function" && /^[a-z]/.test(name) ? value.bind(window) : value;
    }
    // Event listeners on the global object are the window's (the router listens to popstate this way).
    values["addEventListener"] = window.addEventListener.bind(window);
    values["removeEventListener"] = window.removeEventListener.bind(window);
    values["dispatchEvent"] = window.dispatchEvent.bind(window);
    for (const [name, value] of Object.entries(values)) {
      // defineProperty: some of these (navigator) are getters on Node's globalThis.
      Object.defineProperty(globalThis, name, { value, writable: true, configurable: true, enumerable: true });
    }
    // console.log(element) shows <button "Save"> instead of happy-dom's huge object graph.
    // (node:assert ignores this when a comparison fails: see the rule about assert in the header.)
    const inspect = Symbol.for("nodejs.util.inspect.custom");
    Object.defineProperty(window.Node.prototype, inspect, {
      value(this: Node): string {
        if (this.nodeType === 1) {
          try {
            return describeElement(this as unknown as Element);
          } catch {
            return `<${(this as unknown as Element).tagName.toLowerCase()}>`;
          }
        }
        if (this.nodeType === 3) return `#text ${JSON.stringify(shorten((this as unknown as globalThis.Text).data))}`;
        return `#${this.nodeName.replace(/^#/, "")}`;
      },
      configurable: true,
    });
  } else if (options.url !== undefined) {
    installed.happyDOM.setURL(options.url);
    Object.defineProperty(globalThis, "location", { value: installed.location, writable: true, configurable: true });
  }
  return installed;
}

installDom();

// --- render / cleanup ----------------------------------------------------------

export interface Rendered extends Queries {
  /** The <div> the view was mounted in, attached to document.body. */
  readonly container: HTMLElement;
  /** Unmounts the view (disposes its effects) and removes the container. */
  readonly unmount: () => void;
  /** The container's HTML, without Straightedge's comment markers. For debugging, not for assertions. */
  readonly html: () => string;
}

const mounted = new Set<() => void>();

/** Mounts a view in a fresh container attached to document.body. */
export function render(view: () => Child): Rendered {
  if (typeof view !== "function") {
    throw new Error(
      `[straightedge] render() expects a function that returns the view, got ${typeof view}. ` +
        "Fix: render(() => MyComponent(props))."
    );
  }
  const container = document.createElement("div");
  container.setAttribute("data-straightedge-test", "");
  document.body.appendChild(container);
  let dispose: (() => void) | null = null;
  try {
    dispose = mount(container, view);
  } catch (error) {
    container.remove();
    throw error;
  }
  const unmount = (): void => {
    if (!mounted.delete(unmount)) return;
    dispose?.();
    container.remove();
  };
  mounted.add(unmount);
  return {
    container,
    unmount,
    html: () => container.innerHTML.replace(/<!--[\s\S]*?-->/g, ""),
    ...queriesFor(() => container, "render()"),
  };
}

export interface CleanupOptions {
  /** Do not fail when a task is still running (default false: a leftover task leaks into the next test). */
  readonly allowRunningTasks?: boolean;
}

/**
 * Unmounts everything render() mounted, empties document.body and drops the focus.
 * Then fails if a task is still running: its late answer would write into the next test's state.
 */
export function cleanup(options: CleanupOptions = {}): void {
  for (const unmount of [...mounted]) unmount();
  (document.activeElement as HTMLElement | null)?.blur?.();
  document.body.innerHTML = "";
  const tasks = runningTasks();
  if (tasks.length > 0 && options.allowRunningTasks !== true) {
    throw new Error(
      `[straightedge] The test ended while ${describeTasks(tasks)} still running: its answer would arrive during ` +
        "the next test. Fix: `await settle()` before the end of the test, or cancel the task " +
        "(or cleanup({ allowRunningTasks: true }) if leaving it running is the point of the test)."
    );
  }
}

/** Registers cleanup() in node:test's afterEach, for every test of the file. Call it once, at the top. */
export function autoCleanup(options: CleanupOptions = {}): void {
  afterEach(() => cleanup(options));
}

// --- settle ------------------------------------------------------------------

const DEFAULT_TIMEOUT_MS = 2000;

export interface WaitOptions {
  /** Maximum wait, in ms. Default: 2000. */
  readonly timeout?: number;
}

const nextMacrotask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const nextImmediate = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Resolves once no Straightedge task is running and pending promise callbacks have run: the app has
 * finished reacting. Whatever a task awaits (a fake API with a delay, a real fetch), settle() waits for it,
 * up to the timeout; then it fails and names the tasks still running.
 */
export async function settle(options: WaitOptions = {}): Promise<void> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
  const deadline = performance.now() + timeout;
  let idleChecks = 0;
  for (;;) {
    // Idle: an immediate drains the microtasks. Busy: a timer tick lets the task's own timers fire.
    await (runningTasks().length === 0 ? nextImmediate() : nextMacrotask());
    if (runningTasks().length === 0) {
      idleChecks += 1;
      if (idleChecks >= 2) return; // twice in a row: an onSuccess that started another task is caught
    } else {
      idleChecks = 0;
    }
    if (performance.now() > deadline) {
      throw new Error(
        `[straightedge] settle(): after ${timeout} ms, ${describeTasks(runningTasks())} still running. ` +
          "Cause: its run() has not finished (a fake API that never answers, or a real network call). " +
          `Fix: make the fake answer, cancel the task, or wait longer: settle({ timeout: ${timeout * 2} }).`
      );
    }
  }
}

function describeTasks(labels: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const parts = [...counts].map(([label, count]) => (count > 1 ? `${label} (${count} runs)` : label));
  return `${parts.join(", ")} ${labels.length > 1 ? "are" : "is"}`;
}

// --- Text helpers ----------------------------------------------------------------

/** Exact text (after whitespace normalization), or a RegExp tested against the normalized text. */
export type TextMatch = string | RegExp;

const normalize = (text: string): string => text.replace(/\s+/g, " ").trim();

function matcher(match: TextMatch): (text: string) => boolean {
  if (match instanceof RegExp) {
    const regexp = new RegExp(match.source, match.flags.replace(/[gy]/g, "")); // no lastIndex state
    return (text) => regexp.test(text);
  }
  const expected = normalize(match);
  return (text) => text === expected;
}

const showMatch = (match: TextMatch): string => (match instanceof RegExp ? String(match) : JSON.stringify(match));

function shorten(text: string, limit = 50): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function listing(items: readonly string[], limit = 25): string {
  const unique = [...new Set(items)];
  if (unique.length === 0) return "(nothing)";
  const shown = unique.slice(0, limit).join(", ");
  return unique.length > limit ? `${shown}, … and ${unique.length - limit} more` : shown;
}

/** Tags whose text runs into the surrounding text (no implied space between them and their neighbours). */
const INLINE_TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "dfn", "em", "i", "ins", "kbd", "label", "mark",
  "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var", "output",
]);

const CONTROL_TAGS = new Set(["input", "select", "textarea"]);

interface TextMode {
  /** For accessible names: a nested aria-label or alt replaces the content; form controls are skipped. */
  readonly forName: boolean;
}

/** The text a user reads in a node: hidden parts skipped, blocks separated by a space. */
function contentText(node: Node, mode: TextMode, isRoot: boolean): string {
  if (node.nodeType === 3) return (node as globalThis.Text).data;
  if (node.nodeType !== 1) return "";
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (isHiddenSelf(element)) return "";
  if (mode.forName && !isRoot) {
    if (CONTROL_TAGS.has(tag)) return "";
    const label = element.getAttribute("aria-label");
    if (label !== null && label.trim() !== "") return ` ${label} `;
    if (tag === "img") return ` ${element.getAttribute("alt") ?? ""} `;
  }
  const inner = [...element.childNodes].map((child) => contentText(child, mode, false)).join("");
  return INLINE_TAGS.has(tag) ? inner : ` ${inner} `;
}

/** The visible text of an element (getByText). */
function textOf(element: Element): string {
  return normalize(contentText(element, { forName: false }, true));
}

/** The text of an element as an accessible name (labels, names from content). */
function nameText(element: Element): string {
  return normalize(contentText(element, { forName: true }, true));
}

/** Text of the element's own text nodes only. */
function ownText(element: Element): string {
  let text = "";
  for (const child of element.childNodes) if (child.nodeType === 3) text += (child as globalThis.Text).data;
  return normalize(text);
}

// --- Visibility, disabled ----------------------------------------------------------

const NEVER_VISIBLE = new Set(["script", "style", "template", "head", "title", "meta", "link", "noscript"]);

function isHiddenSelf(element: Element): boolean {
  const tag = element.tagName.toLowerCase();
  if (NEVER_VISIBLE.has(tag)) return true;
  if (element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true") return true;
  if (tag === "input" && (element as HTMLInputElement).type === "hidden") return true;
  if (tag === "dialog" && !element.hasAttribute("open")) return true;
  const style = getComputedStyle(element);
  return style.display === "none" || style.visibility === "hidden";
}

/** Hidden itself or through an ancestor: a user cannot see it. */
function isHidden(element: Element): boolean {
  for (let current: Element | null = element; current !== null; current = current.parentElement) {
    if (isHiddenSelf(current)) return true;
  }
  return false;
}

function disabledReason(element: Element): string | null {
  for (let current: Element | null = element; current !== null; current = current.parentElement) {
    const tag = current.tagName.toLowerCase();
    const native = CONTROL_TAGS.has(tag) || tag === "button" || tag === "fieldset" || tag === "option";
    if (native && current.hasAttribute("disabled")) {
      return current === element ? "it is disabled" : `it is inside a disabled <${tag}>`;
    }
    if (current.getAttribute("aria-disabled") === "true") {
      return current === element ? 'it has aria-disabled="true"' : 'it is inside an element with aria-disabled="true"';
    }
  }
  return null;
}

// --- Roles and accessible names ------------------------------------------------------

/** The roles getByRole knows (implicit ones come from the tag, explicit ones from role="..."). */
export type Role =
  | "alert" | "article" | "banner" | "button" | "cell" | "checkbox" | "columnheader" | "combobox"
  | "complementary" | "contentinfo" | "dialog" | "form" | "heading" | "img" | "link" | "list" | "listbox"
  | "listitem" | "main" | "menu" | "menuitem" | "navigation" | "option" | "progressbar" | "radio" | "region"
  | "row" | "searchbox" | "separator" | "slider" | "spinbutton" | "status" | "switch" | "tab" | "table"
  | "tablist" | "tabpanel" | "textbox";

/** What getByRole returns: the native element for roles a test reads values from, HTMLElement otherwise. */
export type RoleElement<R extends Role> = R extends "textbox"
  ? HTMLInputElement | HTMLTextAreaElement
  : R extends "checkbox" | "radio" | "searchbox" | "spinbutton" | "slider"
    ? HTMLInputElement
    : R extends "combobox"
      ? HTMLSelectElement | HTMLInputElement
      : R extends "listbox"
        ? HTMLSelectElement
        : R extends "link"
          ? HTMLAnchorElement
          : R extends "form"
            ? HTMLFormElement
            : HTMLElement;

const NATIVE_FOR_ROLE: Partial<Record<Role, readonly string[]>> = {
  textbox: ["input", "textarea"],
  checkbox: ["input"],
  radio: ["input"],
  searchbox: ["input"],
  spinbutton: ["input"],
  slider: ["input"],
  combobox: ["select", "input"],
  listbox: ["select"],
  link: ["a"],
  form: ["form"],
};

export type RoleOptions<R extends Role> = {
  /** The accessible name: aria-labelledby, aria-label, the <label>, or the text content (buttons, links…). */
  readonly name?: TextMatch;
} & (R extends "heading" ? { readonly level?: 1 | 2 | 3 | 4 | 5 | 6 } : Record<never, never>);

function implicitRole(element: Element): string | null {
  const tag = element.tagName.toLowerCase();
  switch (tag) {
    case "a":
      return element.hasAttribute("href") ? "link" : null;
    case "button":
      return "button";
    case "input": {
      const type = (element.getAttribute("type") ?? "text").toLowerCase();
      if (["button", "submit", "reset", "image"].includes(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "range") return "slider";
      if (type === "number") return "spinbutton";
      if (type === "search") return element.hasAttribute("list") ? "combobox" : "searchbox";
      if (["text", "email", "tel", "url", ""].includes(type)) return element.hasAttribute("list") ? "combobox" : "textbox";
      return null;
    }
    case "textarea":
      return "textbox";
    case "select":
      return element.hasAttribute("multiple") || Number(element.getAttribute("size") ?? "0") > 1 ? "listbox" : "combobox";
    case "option":
      return "option";
    case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
      return "heading";
    case "ul": case "ol": case "menu":
      return "list";
    case "li":
      return "listitem";
    case "form":
      return "form";
    case "dialog":
      return "dialog";
    case "nav":
      return "navigation";
    case "main":
      return "main";
    case "article":
      return "article";
    case "aside":
      return "complementary";
    case "header":
      return element.closest("article, aside, main, nav, section") === null ? "banner" : null;
    case "footer":
      return element.closest("article, aside, main, nav, section") === null ? "contentinfo" : null;
    case "section":
      return element.hasAttribute("aria-label") || element.hasAttribute("aria-labelledby") ? "region" : null;
    case "img":
      return element.getAttribute("alt") === "" ? null : "img";
    case "output":
      return "status";
    case "progress":
      return "progressbar";
    case "table":
      return "table";
    case "tr":
      return "row";
    case "td":
      return "cell";
    case "th":
      return "columnheader";
    case "hr":
      return "separator";
    default:
      return null;
  }
}

function roleOf(element: Element): string | null {
  const explicit = element.getAttribute("role")?.trim().split(/\s+/)[0];
  if (explicit !== undefined && explicit !== "") return explicit === "none" || explicit === "presentation" ? null : explicit;
  return implicitRole(element);
}

/** Roles whose name comes from their content when nothing labels them. */
const NAME_FROM_CONTENT = new Set([
  "button", "link", "heading", "listitem", "option", "tab", "menuitem", "checkbox", "radio", "switch", "cell",
  "columnheader", "row",
]);

function labelsOf(element: Element): Element[] {
  const labels: Element[] = [];
  const id = element.getAttribute("id");
  if (id !== null && id !== "") {
    for (const label of element.ownerDocument.querySelectorAll("label")) {
      if (label.getAttribute("for") === id) labels.push(label);
    }
  }
  const wrapping = element.closest("label");
  if (wrapping !== null && !labels.includes(wrapping)) labels.push(wrapping);
  return labels;
}

/** A simplified accessible name computation (aria-labelledby, aria-label, labels, content, title). */
function accessibleName(element: Element): string {
  const labelledBy = element.getAttribute("aria-labelledby");
  if (labelledBy !== null && labelledBy.trim() !== "") {
    const parts = labelledBy
      .trim()
      .split(/\s+/)
      .map((id) => element.ownerDocument.getElementById(id))
      .filter((target): target is HTMLElement => target !== null)
      .map((target) => nameText(target));
    const name = normalize(parts.join(" "));
    if (name !== "") return name;
  }
  const ariaLabel = element.getAttribute("aria-label");
  if (ariaLabel !== null && ariaLabel.trim() !== "") return normalize(ariaLabel);

  const tag = element.tagName.toLowerCase();
  if (tag === "input") {
    const type = (element.getAttribute("type") ?? "text").toLowerCase();
    if (type === "submit" || type === "reset" || type === "button") {
      const value = (element as HTMLInputElement).value;
      return normalize(value !== "" ? value : type === "submit" ? "Submit" : type === "reset" ? "Reset" : "");
    }
    if (type === "image") return normalize(element.getAttribute("alt") ?? "");
  }
  if (CONTROL_TAGS.has(tag)) {
    const fromLabels = normalize(labelsOf(element).map((label) => nameText(label)).join(" "));
    if (fromLabels !== "") return fromLabels;
  }
  if (tag === "img") return normalize(element.getAttribute("alt") ?? "");
  if (tag === "fieldset") {
    const legend = element.querySelector("legend");
    if (legend !== null) return nameText(legend);
  }
  const role = roleOf(element);
  if (role !== null && NAME_FROM_CONTENT.has(role)) {
    const text = nameText(element);
    if (text !== "") return text;
  }
  return normalize(element.getAttribute("title") ?? (CONTROL_TAGS.has(tag) ? element.getAttribute("placeholder") ?? "" : ""));
}

function headingLevel(element: Element): number | null {
  const ariaLevel = element.getAttribute("aria-level");
  if (ariaLevel !== null) return Number(ariaLevel);
  const match = /^h([1-6])$/.exec(element.tagName.toLowerCase());
  return match === null ? null : Number(match[1]);
}

/** <button "Save">: how errors show an element. */
function describeElement(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const name = accessibleName(element) || textOf(element);
  return name === "" ? `<${tag}>` : `<${tag} "${shorten(name, 40)}">`;
}

function describeRole(element: Element, role: string): string {
  const name = accessibleName(element);
  const level = role === "heading" ? ` (level ${headingLevel(element) ?? "?"})` : "";
  return `${role}${level}${name === "" ? "" : ` "${shorten(name, 40)}"`}`;
}

// --- Queries ---------------------------------------------------------------------

export type LabelledControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export interface Queries {
  /** The one visible element with this text. Throws if none or several (the error lists what is there). */
  getByText(text: TextMatch): HTMLElement;
  /** The one visible element with this text, or null if none. Throws if several. */
  queryByText(text: TextMatch): HTMLElement | null;
  /** Every visible element with this text. Throws if none (use queryAllByText to accept zero). */
  getAllByText(text: TextMatch): HTMLElement[];
  /** Every visible element with this text, possibly none. */
  queryAllByText(text: TextMatch): HTMLElement[];
  /** Waits (up to the timeout) for the one element with this text to appear. */
  findByText(text: TextMatch, options?: WaitOptions): Promise<HTMLElement>;

  /** The one visible element with this role (and name). Throws if none or several. */
  getByRole<R extends Role>(role: R, options?: RoleOptions<R>): RoleElement<R>;
  queryByRole<R extends Role>(role: R, options?: RoleOptions<R>): RoleElement<R> | null;
  getAllByRole<R extends Role>(role: R, options?: RoleOptions<R>): RoleElement<R>[];
  queryAllByRole<R extends Role>(role: R, options?: RoleOptions<R>): RoleElement<R>[];
  findByRole<R extends Role>(role: R, options?: RoleOptions<R> & WaitOptions): Promise<RoleElement<R>>;

  /** The one visible form control (input, textarea, select) labelled so: <label>, aria-label, aria-labelledby. */
  getByLabel(text: TextMatch): LabelledControl;
  queryByLabel(text: TextMatch): LabelledControl | null;
}

interface Search<T extends Element> {
  /** e.g. screen.getByText("Save") */
  readonly describe: (method: string) => string;
  readonly find: () => T[];
  /** Why nothing matched, and what is there instead. */
  readonly explainNone: () => string;
}

class QueryError extends Error {
  readonly kind: "none" | "several";
  constructor(kind: "none" | "several", message: string) {
    super(message);
    this.kind = kind;
  }
}

function getOne<T extends Element>(search: Search<T>, method: string, allowNone: true): T | null;
function getOne<T extends Element>(search: Search<T>, method: string, allowNone: false): T;
function getOne<T extends Element>(search: Search<T>, method: string, allowNone: boolean): T | null {
  const found = search.find();
  if (found.length === 1) return found[0] ?? null;
  if (found.length === 0) {
    if (allowNone) return null;
    throw new QueryError("none", `[straightedge] ${search.describe(method)}: nothing found. ${search.explainNone()}`);
  }
  const all = method.replace(/^(get|query)By/, "getAllBy");
  throw new QueryError(
    "several",
    `[straightedge] ${search.describe(method)}: ${found.length} elements match: ${listing(found.map(describeElement), 10)}. ` +
      `Fix: use ${all}(...) if several are expected, a more precise text or name, ` +
      "or search inside one part of the page: within(element).getBy...(...)."
  );
}

function getAll<T extends Element>(search: Search<T>, method: string): T[] {
  const found = search.find();
  if (found.length === 0) {
    throw new QueryError(
      "none",
      `[straightedge] ${search.describe(method)}: nothing found. ${search.explainNone()} ` +
        "(To accept zero results, use queryAll.)"
    );
  }
  return found;
}

async function waitFor<T extends Element>(search: Search<T>, method: string, options: WaitOptions): Promise<T> {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
  const deadline = performance.now() + timeout;
  for (;;) {
    try {
      return getOne(search, method.replace(/^find/, "get"), false);
    } catch (error) {
      if (!(error instanceof QueryError) || error.kind === "several") throw error; // several will not fix itself
      if (performance.now() > deadline) {
        const tasks = runningTasks();
        const running = tasks.length > 0 ? ` Still running: ${describeTasks(tasks).replace(/ (is|are)$/, "")}.` : "";
        throw new Error(
          `[straightedge] ${search.describe(method)}: nothing appeared within ${timeout} ms.${running} ` +
            `${search.explainNone()} If it takes longer, pass { timeout: ${timeout * 2} }.`
        );
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function visibleElements(root: Element): Element[] {
  const hiddenCache = new Map<Element, boolean>();
  const hidden = (element: Element): boolean => {
    const cached = hiddenCache.get(element);
    if (cached !== undefined) return cached;
    const parent = element.parentElement;
    const result = isHiddenSelf(element) || (parent !== null && parent !== root.parentElement && hidden(parent));
    hiddenCache.set(element, result);
    return result;
  };
  if (isHidden(root)) return [];
  return [...root.querySelectorAll("*")].filter((element) => !hidden(element));
}

function textSearch(root: () => Element, scope: string, text: TextMatch): Search<HTMLElement> {
  const matches = matcher(text);
  return {
    describe: (method) => `${scope}.${method}(${showMatch(text)})`,
    find: () => {
      const candidates = new Map<Element, "own" | "full">();
      for (const element of visibleElements(root())) {
        if (matches(ownText(element))) candidates.set(element, "own");
        else if (matches(textOf(element))) candidates.set(element, "full");
      }
      // An element matched through its whole text gives way to a descendant that matches too
      // (the <li> rather than the <ul> around it).
      return [...candidates]
        .filter(([element, how]) => how === "own" || ![...candidates.keys()].some((other) => other !== element && element.contains(other)))
        .map(([element]) => element as HTMLElement);
    },
    explainNone: () => {
      const texts = visibleElements(root()).map(ownText).filter((own) => own !== "");
      const needle = typeof text === "string" ? normalize(text).toLowerCase() : null;
      const close = needle === null ? [] : texts.filter((own) => own.toLowerCase().includes(needle) || needle.includes(own.toLowerCase()));
      const closeHint =
        close.length > 0
          ? ` Close: ${listing(close.map((own) => JSON.stringify(shorten(own))), 5)}; the match is exact (whitespace aside): ` +
            `use the full text, or a RegExp for a part of it (/${typeof text === "string" ? escapeRegExp(normalize(text)) : ""}/).`
          : "";
      return (
        `Visible text: ${listing(texts.map((own) => JSON.stringify(shorten(own))))}.${closeHint} ` +
        "Fix: use the text exactly as shown, a RegExp, or findByText(...) if it appears later (after a task)."
      );
    },
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

function roleSearch<R extends Role>(root: () => Element, scope: string, role: R, options: RoleOptions<R>): Search<RoleElement<R>> {
  const name = options.name;
  const level = "level" in options ? (options as { readonly level?: number }).level : undefined;
  const nameMatches = name === undefined ? () => true : matcher(name);
  const shownOptions = [
    ...(name === undefined ? [] : [`name: ${showMatch(name)}`]),
    ...(level === undefined ? [] : [`level: ${level}`]),
  ];
  return {
    describe: (method) =>
      `${scope}.${method}(${JSON.stringify(role)}${shownOptions.length === 0 ? "" : `, { ${shownOptions.join(", ")} }`})`,
    find: () => {
      const found = visibleElements(root()).filter(
        (element) =>
          roleOf(element) === role &&
          (level === undefined || headingLevel(element) === level) &&
          nameMatches(accessibleName(element))
      );
      const natives = NATIVE_FOR_ROLE[role];
      if (natives !== undefined) {
        for (const element of found) {
          if (!natives.includes(element.tagName.toLowerCase())) {
            throw new Error(
              `[straightedge] getByRole(${JSON.stringify(role)}) found ${describeElement(element)} with role="${role}": ` +
                `this role is returned typed as a native <${natives.join("> or <")}>, which it is not. ` +
                `Fix: use the native element in the app (better for accessibility too), or query it with getByText.`
            );
          }
        }
      }
      return found as RoleElement<R>[];
    },
    explainNone: () => {
      const all = visibleElements(root()).flatMap((element) => {
        const elementRole = roleOf(element);
        return elementRole === null ? [] : [{ element, role: elementRole }];
      });
      const sameRole = all.filter((entry) => entry.role === role);
      const sameRoleText =
        sameRole.length > 0
          ? `There are ${sameRole.length} "${role}" but with other names: ${listing(sameRole.map((entry) => describeRole(entry.element, entry.role)), 10)}. `
          : `There is no "${role}" here. `;
      return (
        `${sameRoleText}Roles found: ${listing(all.map((entry) => describeRole(entry.element, entry.role)))}. ` +
        "Fix: use a role and name from this list (the name is the label, aria-label, or the visible text), " +
        `or findByRole(...) if it appears later.`
      );
    },
  };
}

function labelSearch(root: () => Element, scope: string, text: TextMatch): Search<LabelledControl> {
  const matches = matcher(text);
  const controls = (): LabelledControl[] =>
    visibleElements(root()).filter((element): element is LabelledControl => CONTROL_TAGS.has(element.tagName.toLowerCase()));
  return {
    describe: (method) => `${scope}.${method}(${showMatch(text)})`,
    find: () => controls().filter((control) => matches(accessibleName(control))),
    explainNone: () => {
      const labels = controls().map((control) => `${describeRole(control, roleOf(control) ?? control.tagName.toLowerCase())}`);
      return (
        `Form controls found: ${listing(labels)}. ` +
        'Fix: use one of these labels, or give the control a label: <label for="id">, a wrapping <label>, or aria-label.'
      );
    },
  };
}

function queriesFor(root: () => Element, scope: string): Queries {
  return {
    getByText: (text) => getOne(textSearch(root, scope, text), "getByText", false),
    queryByText: (text) => getOne(textSearch(root, scope, text), "queryByText", true),
    getAllByText: (text) => getAll(textSearch(root, scope, text), "getAllByText"),
    queryAllByText: (text) => textSearch(root, scope, text).find(),
    findByText: (text, options = {}) => waitFor(textSearch(root, scope, text), "findByText", options),
    getByRole: (role, options = {}) => getOne(roleSearch(root, scope, role, options), "getByRole", false),
    queryByRole: (role, options = {}) => getOne(roleSearch(root, scope, role, options), "queryByRole", true),
    getAllByRole: (role, options = {}) => getAll(roleSearch(root, scope, role, options), "getAllByRole"),
    queryAllByRole: (role, options = {}) => roleSearch(root, scope, role, options).find(),
    findByRole: (role, options = {}) => waitFor(roleSearch(root, scope, role, options), "findByRole", options),
    getByLabel: (text) => getOne(labelSearch(root, scope, text), "getByLabel", false),
    queryByLabel: (text) => getOne(labelSearch(root, scope, text), "queryByLabel", true),
  };
}

/** Queries over the whole page (document.body). */
export const screen: Queries = queriesFor(() => document.body, "screen");

/** Queries inside one element: within(screen.getByRole("dialog")).getByRole("button", { name: "OK" }). */
export function within(element: Element): Queries {
  if (!(element instanceof Element)) {
    throw new Error(`[straightedge] within() expects an element, got ${element === null ? "null" : typeof element}.`);
  }
  return queriesFor(() => element, `within(${describeElement(element)})`);
}

// --- user: what a person does ----------------------------------------------------------

/** Keys press() knows. A single character is also accepted (e.g. "a"). */
export type Key =
  | "Enter" | "Escape" | "Tab" | "Backspace" | "Delete" | " "
  | "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End" | "PageUp" | "PageDown";

const KEYS = new Set<string>([
  "Enter", "Escape", "Tab", "Backspace", "Delete", " ",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown",
]);

const TEXT_INPUT_TYPES = new Set(["text", "email", "tel", "url", "search", "password", "number", ""]);

/** The value of each text control when it got the focus: change fires on blur if it differs. */
const valueAtFocus = new WeakMap<Element, string>();

/** Microtasks only: never a timer, so whether a fake API answered never depends on timing. */
async function drainMicrotasks(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

function assertUsable(action: string, element: unknown): asserts element is HTMLElement {
  if (!(element instanceof HTMLElement)) {
    throw new Error(
      `[straightedge] user.${action}() expects an element, got ${element === null ? "null" : typeof element}. ` +
        "Fix: pass the result of a query, e.g. screen.getByRole(\"button\", { name: \"Save\" })."
    );
  }
  if (!element.isConnected) {
    throw new Error(
      `[straightedge] user.${action}(${describeElement(element)}): the element is no longer in the page, ` +
        "so a user could not reach it (it was probably replaced by a re-render). " +
        "Fix: query it again after the change instead of keeping an old reference."
    );
  }
  if (isHidden(element)) {
    throw new Error(
      `[straightedge] user.${action}(${describeElement(element)}): the element is hidden, a user could not reach it. ` +
        "Fix: first do what makes it visible (open the menu, the dialog…), or assert that it is hidden."
    );
  }
  const reason = disabledReason(element);
  if (reason !== null) {
    throw new Error(
      `[straightedge] user.${action}(${describeElement(element)}): ${reason}, a user could not use it. ` +
        "Fix: bring the page to the state where it is enabled (e.g. fill the required fields first), " +
        "or assert that it is disabled instead."
    );
  }
}

function isTextControl(element: Element): element is HTMLInputElement | HTMLTextAreaElement {
  const tag = element.tagName.toLowerCase();
  if (tag === "textarea") return true;
  return tag === "input" && TEXT_INPUT_TYPES.has((element.getAttribute("type") ?? "text").toLowerCase());
}

function isFocusable(element: Element): boolean {
  const tag = element.tagName.toLowerCase();
  if (CONTROL_TAGS.has(tag) || tag === "button") return true;
  if (tag === "a" && element.hasAttribute("href")) return true;
  return element.hasAttribute("tabindex") || element.getAttribute("contenteditable") === "true";
}

function fireChangeIfEdited(element: Element | null): void {
  if (element === null || !isTextControl(element)) return;
  const before = valueAtFocus.get(element);
  if (before !== undefined && before !== element.value) {
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }
  valueAtFocus.delete(element);
}

/** Moves the focus like a click or Tab would: the previous control gets change (if edited) and blur. */
function moveFocus(target: HTMLElement): void {
  const previous = document.activeElement as HTMLElement | null;
  if (previous === target) return;
  if (isFocusable(target)) {
    fireChangeIfEdited(previous);
    target.focus();
    if (isTextControl(target)) valueAtFocus.set(target, target.value);
  } else if (previous !== null && previous !== document.body) {
    fireChangeIfEdited(previous);
    previous.blur();
  }
}

function mouse(type: string, element: Element, detail = 1): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, detail });
  element.dispatchEvent(event);
  return event;
}

function clickOnce(element: HTMLElement, detail = 1): void {
  const Pointer = globalThis.PointerEvent as typeof PointerEvent | undefined;
  if (Pointer !== undefined) element.dispatchEvent(new Pointer("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
  mouse("mousedown", element, detail);
  moveFocus(element);
  if (Pointer !== undefined) element.dispatchEvent(new Pointer("pointerup", { bubbles: true, cancelable: true, button: 0 }));
  mouse("mouseup", element, detail);
  mouse("click", element, detail); // happy-dom runs the default action: toggle a checkbox, submit a form, follow a link
}

function assertTextControl(action: string, element: HTMLElement): asserts element is HTMLInputElement | HTMLTextAreaElement {
  if (!isTextControl(element)) {
    const hint =
      element instanceof HTMLInputElement && (element.type === "checkbox" || element.type === "radio")
        ? "user.check(...) / user.uncheck(...)"
        : element instanceof HTMLSelectElement
          ? "user.select(element, value)"
          : 'a text field, e.g. screen.getByLabel("Title")';
    throw new Error(
      `[straightedge] user.${action}(${describeElement(element)}): this element does not take typed text. Fix: use ${hint}.`
    );
  }
  if (element.readOnly) {
    throw new Error(
      `[straightedge] user.${action}(${describeElement(element)}): the field is read-only, a user could not type in it. ` +
        "Fix: assert that it is read-only, or reach the state where it is editable."
    );
  }
}

/** One edit, the way a browser does it: beforeinput (cancelable), the new value, input. */
function editValue(element: HTMLInputElement | HTMLTextAreaElement, inputType: string, data: string | null, next: string): void {
  const before = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType, data });
  element.dispatchEvent(before);
  if (before.defaultPrevented) return;
  element.value = next;
  element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data }));
}

function keyboard(type: "keydown" | "keyup", key: string, element: Element): KeyboardEvent {
  const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true, composed: true });
  element.dispatchEvent(event);
  return event;
}

function focusTarget(): HTMLElement {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active : document.body;
}

/** The submit button that implicit submission would use, if the form has one. */
function defaultButton(form: HTMLFormElement): HTMLButtonElement | HTMLInputElement | null {
  for (const element of form.querySelectorAll("button, input")) {
    const type = (element.getAttribute("type") ?? (element.tagName.toLowerCase() === "button" ? "submit" : "text")).toLowerCase();
    if (type === "submit" || type === "image") return element as HTMLButtonElement | HTMLInputElement;
  }
  return null;
}

function tabOrder(): HTMLElement[] {
  return visibleElements(document.body).filter(
    (element): element is HTMLElement =>
      element instanceof HTMLElement && isFocusable(element) && disabledReason(element) === null && element.getAttribute("tabindex") !== "-1"
  );
}

/** What the browser does after an unprevented keydown. */
function keyDefault(key: string, target: HTMLElement): void {
  if (key === "Enter") {
    if (target instanceof HTMLInputElement && isTextControl(target) && target.form !== null) {
      const button = defaultButton(target.form);
      if (button !== null && disabledReason(button) !== null) return; // a disabled default button blocks it
      target.form.requestSubmit(button ?? undefined);
    } else if (target instanceof HTMLButtonElement || (target instanceof HTMLAnchorElement && target.hasAttribute("href"))) {
      clickOnce(target);
    }
  } else if (key === "Backspace" && isTextControl(target)) {
    if (target.value !== "") editValue(target, "deleteContentBackward", null, target.value.slice(0, -1));
  } else if (key === "Tab") {
    const order = tabOrder();
    const next = order[(order.indexOf(target) + 1) % Math.max(order.length, 1)];
    if (next !== undefined) moveFocus(next);
  }
}

export const user = {
  /** Clicks like a mouse: pointer and mouse events, focus, then click (with the browser's default action). */
  async click(element: Element): Promise<void> {
    assertUsable("click", element);
    clickOnce(element);
    await drainMicrotasks();
  },

  /** Two clicks then dblclick. */
  async dblclick(element: Element): Promise<void> {
    assertUsable("dblclick", element);
    clickOnce(element, 1);
    clickOnce(element, 2);
    mouse("dblclick", element, 2);
    await drainMicrotasks();
  },

  /**
   * Focuses the field, then types character by character (keydown, beforeinput, input, keyup each):
   * reactive bindings and the journal see what a browser would show them. The text is appended to the
   * current value; call user.clear() first to replace it. change fires when the field loses focus.
   */
  async type(element: Element, text: string): Promise<void> {
    assertUsable("type", element);
    assertTextControl("type", element);
    moveFocus(element);
    for (const character of text) {
      const down = keyboard("keydown", character, element);
      const full = element.maxLength >= 0 && element.value.length >= element.maxLength;
      if (!down.defaultPrevented && !full) editValue(element, "insertText", character, element.value + character);
      keyboard("keyup", character, element);
    }
    await drainMicrotasks();
  },

  /** Focuses the field and deletes its content (one input event, like select-all + Delete). */
  async clear(element: Element): Promise<void> {
    assertUsable("clear", element);
    assertTextControl("clear", element);
    moveFocus(element);
    if (element.value !== "") editValue(element, "deleteContentBackward", null, "");
    await drainMicrotasks();
  },

  /**
   * Presses a key on the focused element, or on `element` (focused first): keydown, the browser's default
   * action if not prevented, keyup. Default actions: Enter in a text input submits its form (requestSubmit,
   * unless the submit button is disabled), Enter on a button or link clicks it, Space clicks a button or
   * toggles a checkbox, Backspace deletes a character, Tab moves the focus. To type text, use user.type().
   */
  async press(key: Key | (string & {}), element?: Element): Promise<void> {
    if (!KEYS.has(key) && [...key].length !== 1) {
      const known = [...KEYS].find((name) => name.toLowerCase() === key.toLowerCase());
      const fix = key.toLowerCase() === "space" ? '" "' : known !== undefined ? JSON.stringify(known) : `one of ${[...KEYS].map((name) => JSON.stringify(name)).join(", ")}`;
      throw new Error(`[straightedge] user.press(${JSON.stringify(key)}): unknown key name. Fix: use ${fix} (KeyboardEvent.key values).`);
    }
    if (element !== undefined) {
      assertUsable("press", element);
      moveFocus(element);
    }
    const target = element ?? focusTarget();
    const down = keyboard("keydown", key, target);
    if (!down.defaultPrevented) keyDefault(key, target);
    const up = keyboard("keyup", key, target);
    if (key === " " && !up.defaultPrevented && !down.defaultPrevented) {
      const toggles = target instanceof HTMLInputElement && (target.type === "checkbox" || target.type === "radio");
      if (target instanceof HTMLButtonElement || toggles) clickOnce(target);
    }
    await drainMicrotasks();
  },

  /** Picks an option in a <select>, by value or by visible text; fires input and change. */
  async select(element: Element, option: string): Promise<void> {
    assertUsable("select", element);
    if (!(element instanceof HTMLSelectElement)) {
      throw new Error(`[straightedge] user.select(${describeElement(element)}): not a <select>. Fix: pass the <select> (getByRole("combobox", { name })).`);
    }
    const options = [...element.options];
    const chosen = options.find((candidate) => candidate.value === option) ?? options.find((candidate) => normalize(candidate.text) === normalize(option));
    if (chosen === undefined) {
      throw new Error(
        `[straightedge] user.select(${describeElement(element)}, ${JSON.stringify(option)}): no such option. ` +
          `Options (value "text"): ${listing(options.map((candidate) => `${JSON.stringify(candidate.value)} ${JSON.stringify(normalize(candidate.text))}`))}. ` +
          "Fix: pass one of these values or texts."
      );
    }
    if (chosen.disabled) {
      throw new Error(`[straightedge] user.select(${describeElement(element)}, ${JSON.stringify(option)}): this option is disabled, a user could not pick it.`);
    }
    moveFocus(element);
    chosen.selected = true;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    await drainMicrotasks();
  },

  /** Checks a checkbox or a radio button by clicking it. Refuses one already checked (a click would uncheck it). */
  async check(element: Element): Promise<void> {
    assertUsable("check", element);
    assertCheckable("check", element);
    if (element.checked) {
      throw new Error(
        `[straightedge] user.check(${describeElement(element)}): already checked, a click would uncheck it. ` +
          "Fix: assert it is checked, or use user.uncheck() / user.click() if that is the point."
      );
    }
    clickOnce(element);
    await drainMicrotasks();
  },

  /** Unchecks a checkbox by clicking it. Refuses one already unchecked. */
  async uncheck(element: Element): Promise<void> {
    assertUsable("uncheck", element);
    assertCheckable("uncheck", element);
    if (element.type === "radio") {
      throw new Error(`[straightedge] user.uncheck(${describeElement(element)}): a radio button cannot be unchecked by a user. Fix: check another radio of the group.`);
    }
    if (!element.checked) {
      throw new Error(`[straightedge] user.uncheck(${describeElement(element)}): already unchecked. Fix: assert it is unchecked, or use user.check().`);
    }
    clickOnce(element);
    await drainMicrotasks();
  },

  /** Submits a form as its submit button would (requestSubmit: submit event, cancelable). */
  async submit(element: Element): Promise<void> {
    assertUsable("submit", element);
    if (!(element instanceof HTMLFormElement)) {
      throw new Error(
        `[straightedge] user.submit(${describeElement(element)}): not a <form>. ` +
          'Fix: pass the form (getByRole("form") or element.closest("form")), or click its submit button.'
      );
    }
    element.requestSubmit();
    await drainMicrotasks();
  },

  /** Moves the focus to the element (the previously focused field gets change if edited, then blur). */
  async focus(element: Element): Promise<void> {
    assertUsable("focus", element);
    if (!isFocusable(element)) {
      throw new Error(
        `[straightedge] user.focus(${describeElement(element)}): this element cannot take the focus. ` +
          "Fix: focus a control (input, button, link…) or give the element a tabindex in the app."
      );
    }
    moveFocus(element);
    await drainMicrotasks();
  },

  /** Takes the focus away from the element: change (if its value was edited), then blur. */
  async blur(element: Element): Promise<void> {
    if (!(element instanceof HTMLElement) || document.activeElement !== element) {
      throw new Error(
        `[straightedge] user.blur(${element instanceof Element ? describeElement(element) : String(element)}): the element does not have the focus. ` +
          "Fix: focus it first (user.focus, user.click or user.type)."
      );
    }
    fireChangeIfEdited(element);
    element.blur();
    await drainMicrotasks();
  },
};

function assertCheckable(action: string, element: HTMLElement): asserts element is HTMLInputElement {
  if (!(element instanceof HTMLInputElement) || (element.type !== "checkbox" && element.type !== "radio")) {
    throw new Error(
      `[straightedge] user.${action}(${describeElement(element)}): not a checkbox or radio button. ` +
        'Fix: pass the checkbox, e.g. screen.getByRole("checkbox", { name: "Done" }).'
    );
  }
}

// --- journalLines --------------------------------------------------------------

/**
 * Runs the block with the journal on and returns what it recorded, as text lines without the parts that
 * vary from one run to the next (entry numbers, durations). Run numbers restart at 1 for each task.
 *
 *   const lines = await journalLines(async () => { await user.click(save); await settle(); });
 *   assert.deepEqual(lines, ["todos.tasks.save [run 1] ▶ start()", ..., "todos.tasks.save [run 1] ✔ success"]);
 */
export async function journalLines(block: () => void | Promise<void>): Promise<string[]> {
  const wasEnabled = journal.isEnabled;
  if (!wasEnabled) journal.enable();
  const recorded: JournalEntry[] = [];
  const unsubscribe = journal.subscribe((entry, replaced) => {
    const index = replaced === null ? -1 : recorded.indexOf(replaced);
    if (index === -1) recorded.push(entry);
    else recorded[index] = entry;
  });
  try {
    await block();
  } finally {
    unsubscribe();
    if (!wasEnabled) journal.disable();
  }
  const runs = new Map<string, number>();
  const runNumber = (entry: JournalEntry): number | undefined => {
    if (entry.run === undefined) return undefined;
    const key = `${entry.label}#${entry.run}`;
    if (!runs.has(key)) runs.set(key, [...runs.keys()].filter((other) => other.startsWith(`${entry.label}#`)).length + 1);
    return runs.get(key);
  };
  return recorded
    .sort((a, b) => a.id - b.id)
    .flatMap((entry) => {
      const run = runNumber(entry);
      const [header = "", ...changes] = formatEntry(run === undefined ? entry : { ...entry, run });
      const stable = header
        .replace(/^(↳ )?#\d+ /, "$1")
        .replace(/ after \d+ ms/, "")
        .replace(/ in \d+\.\d s$/, "");
      return [stable, ...changes];
    });
}
