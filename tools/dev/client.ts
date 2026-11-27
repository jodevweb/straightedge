// The dev client: injected by the dev server into every HTML page, as a classic script that runs BEFORE the app.
// Bundled on the fly by tools/dev/server.ts and served at /__straightedge/client.js.
//
// It listens to the server's events (/__straightedge/events, server-sent events):
//   reload    the bundle changed: save every store's state (src/hmr.ts) and the scroll position in
//             sessionStorage, reload the page. At boot the saved state goes to globalThis.__STRAIGHTEDGE_RESTORE__,
//             where defineStore picks it up. Local component state is lost (see src/hmr.ts).
//   css       a stylesheet changed: swap its <link> without reloading.
//   problems  the current type errors, architecture violations and bundle errors: shown in an overlay
//             (click to dismiss; it disappears by itself when the list is empty).
//   hello     sent on connection, with the server's id: a different id means the server restarted, so reload.

import type { DevGlobals } from "../../src/hmr.ts";
import type { Problem } from "./problems.ts";

const STORAGE_KEY = "straightedge:reload";
const DISMISSED_KEY = "straightedge:dismissed-problems";
const devGlobals = globalThis as DevGlobals;

interface SavedPage {
  readonly stores: Record<string, unknown>;
  readonly scrollX: number;
  readonly scrollY: number;
}

// 1. Boot: before the app module runs (module scripts run after classic ones).
devGlobals.__STRAIGHTEDGE_DEV__ = true;
const saved = readSaved();
if (saved !== null) {
  devGlobals.__STRAIGHTEDGE_RESTORE__ = saved.stores;
  addEventListener("load", () => {
    // The app mounted synchronously in its module: the page has its height again.
    requestAnimationFrame(() => scrollTo(saved.scrollX, saved.scrollY));
    const handle = devGlobals.__STRAIGHTEDGE_HMR__;
    const restored = handle?.restored.length ?? 0;
    const ignored = handle?.ignored.length ?? 0;
    const plural = restored === 1 ? "store" : "stores";
    toast(
      ignored === 0
        ? `Reloaded, state kept (${restored} ${plural})`
        : `Reloaded, state kept (${restored} ${plural}, ${ignored} reset: see console)`
    );
  });
}

function readSaved(): SavedPage | null {
  try {
    const text = sessionStorage.getItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    return text === null ? null : (JSON.parse(text) as SavedPage);
  } catch {
    return null;
  }
}

function reloadKeepingState(): void {
  const page: SavedPage = {
    stores: devGlobals.__STRAIGHTEDGE_HMR__?.snapshot() ?? {},
    scrollX,
    scrollY,
  };
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(page));
  } catch (error) {
    console.warn("[straightedge] Reload: the state could not be saved (sessionStorage unavailable).", error);
  }
  location.reload();
}

// 2. Server events.
let serverId: string | null = null;
const events = new EventSource("/__straightedge/events");
events.addEventListener("hello", (event) => {
  const id = (event as MessageEvent<string>).data;
  if (serverId !== null && serverId !== id) reloadKeepingState();
  serverId = id;
});
events.addEventListener("reload", () => reloadKeepingState());
events.addEventListener("css", (event) => swapStylesheet((event as MessageEvent<string>).data));
events.addEventListener("problems", (event) => {
  showProblems(JSON.parse((event as MessageEvent<string>).data) as Problem[]);
});

function swapStylesheet(path: string): void {
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || url.pathname !== path) continue;
    url.searchParams.set("t", String(Date.now()));
    const next = link.cloneNode() as HTMLLinkElement;
    next.href = url.href;
    // Removed only once the new sheet is loaded: no flash of unstyled content.
    next.addEventListener("load", () => link.remove());
    next.addEventListener("error", () => next.remove());
    link.after(next);
  }
}

// 3. UI: self-contained (shadow DOM, own styles), light and dark.
const STYLES = `
  :host { all: initial; }
  .toast, .overlay { font: 13px/1.45 ui-sans-serif, system-ui, sans-serif; color: #1c1c1e; }
  .toast { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; padding: 8px 12px; border-radius: 8px;
    background: #ffffff; box-shadow: 0 4px 16px rgb(0 0 0 / 0.18); border: 1px solid #d8d8dc;
    transition: opacity 0.3s; }
  .overlay { position: fixed; inset: 0; z-index: 2147483646; overflow: auto; cursor: pointer;
    background: rgb(250 250 252 / 0.96); padding: 24px 16px; box-sizing: border-box; }
  .panel { max-width: 900px; margin: 0 auto; }
  h1 { font-size: 16px; margin: 0 0 4px; color: #b3261e; }
  .hint { margin: 0 0 16px; color: #5f5f66; }
  .problem { margin: 0 0 12px; padding: 10px 12px; border-radius: 8px; background: #ffffff;
    border: 1px solid #e3e3e8; border-left: 4px solid #b3261e; }
  .where { font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #3b3b40; }
  .source { text-transform: uppercase; font-size: 11px; letter-spacing: 0.04em; color: #7a7a80; margin-right: 6px; }
  .message { white-space: pre-wrap; margin: 4px 0 0; font: 12.5px/1.45 ui-monospace, Menlo, Consolas, monospace; }
  .fix { margin: 6px 0 0; color: #1b6e3a; }
  @media (prefers-color-scheme: dark) {
    .toast, .overlay { color: #ececf1; }
    .toast { background: #2a2a2e; border-color: #3d3d42; }
    .overlay { background: rgb(18 18 20 / 0.96); }
    h1 { color: #ff8a80; }
    .hint { color: #a0a0a8; }
    .problem { background: #1f1f23; border-color: #34343a; border-left-color: #ff8a80; }
    .where { color: #c8c8d0; }
    .fix { color: #7fd99a; }
  }
`;

let host: ShadowRoot | null = null;
function ui(): ShadowRoot {
  if (host !== null) return host;
  const element = document.createElement("straightedge-dev");
  document.documentElement.append(element);
  host = element.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = STYLES;
  host.append(style);
  return host;
}

function toast(text: string): void {
  const element = document.createElement("div");
  element.className = "toast";
  element.setAttribute("role", "status");
  element.textContent = text;
  ui().append(element);
  setTimeout(() => (element.style.opacity = "0"), 2200);
  setTimeout(() => element.remove(), 2600);
}

let overlay: HTMLElement | null = null;
function showProblems(problems: readonly Problem[]): void {
  overlay?.remove();
  overlay = null;
  const signature = JSON.stringify(problems);
  if (problems.length === 0) {
    sessionStorage.removeItem(DISMISSED_KEY);
    return;
  }
  // Dismissed: stays hidden across reloads until the list changes.
  if (sessionStorage.getItem(DISMISSED_KEY) === signature) return;
  for (const problem of problems) {
    console.error(`[straightedge] ${where(problem)} ${problem.message}${problem.fix ? `\nFix: ${problem.fix}` : ""}`);
  }
  const element = document.createElement("div");
  element.className = "overlay";
  element.setAttribute("role", "alert");
  const panel = document.createElement("div");
  panel.className = "panel";
  const title = document.createElement("h1");
  title.textContent = `${problems.length} problem${problems.length === 1 ? "" : "s"}`;
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = problems.some((problem) => problem.source === "bundle")
    ? "The bundle failed: the page runs the last version that built. Click to dismiss."
    : "The page still runs the new code. Click to dismiss; this disappears once everything is fixed.";
  panel.append(title, hint);
  for (const problem of problems) {
    const item = document.createElement("div");
    item.className = "problem";
    const head = document.createElement("div");
    head.className = "where";
    const source = document.createElement("span");
    source.className = "source";
    source.textContent = problem.rule === undefined ? problem.source : `${problem.source} · ${problem.rule}`;
    head.append(source, where(problem));
    const message = document.createElement("pre");
    message.className = "message";
    message.textContent = problem.message;
    item.append(head, message);
    if (problem.fix !== undefined) {
      const fix = document.createElement("p");
      fix.className = "fix";
      fix.textContent = `Fix: ${problem.fix}`;
      item.append(fix);
    }
    panel.append(item);
  }
  element.append(panel);
  element.addEventListener("click", () => {
    sessionStorage.setItem(DISMISSED_KEY, signature);
    element.remove();
    overlay = null;
  });
  ui().append(element);
  overlay = element;
}

function where(problem: Problem): string {
  return problem.line === undefined ? problem.file : `${problem.file}:${problem.line}:${problem.column ?? 1}`;
}
