// Journal: what actually happened in the app, readable without opening the code.
//
//   journal.enable({ console: true });
//
// Every action and every task step produces an entry: who, with what, and above all
// what changed in the state (before → after). Off by default: no cost in production.
//
// Sample output:
//   #12 todos.actions.toggleTodo("a2")
//       todos.state.todos: ~ a2 { done: false → true }
//   #13 todos.tasks.createTodo [run 2] ▶ start({ id: "9c1…", title: "Bread" })
//       todos.state.todos: + { id: "9c1…", title: "Bread", done: false, syncing: true }
//       todos.state.draft: "Bread" → ""
//   #14 todos.tasks.createTodo [run 2] ✔ success after 1003 ms
//   #15 todos.actions.setDraft("Milk") ×4 in 0.6 s
//       todos.state.draft: "" → "Milk"
//
// Grouping: repeated calls to the same action (e.g. typing) form a single entry,
// marked ×N, if and only if:
//   - it is the same action, called directly (not from another action or a task);
//   - nothing else was recorded between the two calls;
//   - less than GROUP_WINDOW_MS separates two calls;
//   - they change the same states, each call starting where the previous one ended;
//   - those states are simple values (text, number, boolean) that each call replaces.
//     A list or an object is never grouped: checking two tasks is two decisions.
// The entry keeps the initial state, the final state, and the arguments of the last call.
// An action that throws is never grouped.

import { signal } from "./signals.ts";
import type { ReadonlySignal } from "./signals.ts";

// --- Public types ------------------------------------------------------------

export interface StateChange {
  /** Full state name, e.g. "todos.state.draft". */
  readonly state: string;
  readonly before: unknown;
  readonly after: unknown;
}

export type EntryKind =
  | "action"
  | "task-start"
  | "task-success"
  | "task-error"
  | "task-cancel"
  | "task-ignored"
  | "task-discarded";

export interface JournalEntry {
  readonly id: number;
  /** Date.now() when the entry began. */
  readonly time: number;
  readonly kind: EntryKind;
  /** The action or task, e.g. "todos.actions.toggleTodo" or "todos.tasks.createTodo". */
  readonly label: string;
  readonly args: readonly unknown[];
  /** Run number, to link the steps of one task run. */
  readonly run?: number;
  /** Time elapsed since the run started (tasks). */
  readonly elapsedMs?: number;
  readonly result?: unknown;
  readonly error?: unknown;
  /** Entry that triggered this one (e.g. a task whose onError calls notifications.notify). */
  readonly parent?: number;
  /** Exception thrown by the action itself. */
  readonly exception?: unknown;
  readonly durationMs: number;
  readonly changes: readonly StateChange[];
  /** Number of calls grouped in this entry (absent = one). */
  readonly repeated?: number;
  /** Time between the first and the last grouped call. */
  readonly spanMs?: number;
}

/** Maximum delay between two calls for them to be grouped. */
export const GROUP_WINDOW_MS = 1000;

export interface JournalOptions {
  /** Write every entry to the browser console. */
  readonly console?: boolean;
  /** Number of entries kept in memory (the oldest are dropped). Default: 500. */
  readonly max?: number;
}

/** What an entry describes, provided by runAction and tasks. */
export interface EntryMeta {
  readonly kind: EntryKind;
  readonly args?: readonly unknown[];
  readonly run?: number;
  readonly elapsedMs?: number;
  readonly result?: unknown;
  readonly error?: unknown;
}

// --- Internal state ----------------------------------------------------------

interface OpenEntry {
  readonly id: number;
  readonly time: number;
  readonly startedAt: number;
  readonly label: string;
  readonly meta: EntryMeta;
  readonly changes: Map<string, { before: unknown; after: unknown }>;
  readonly parent: number | null;
}

let enabled = false;
let max = 500;
let nextId = 1;
let consoleListener: (() => void) | null = null;
/** Last published entry: its real id (not the group's) and the time of its call. */
let lastPublished: { readonly id: number; readonly time: number } | null = null;
const openEntries: OpenEntry[] = []; // stack: the last one receives the changes
/** replaced: the entry this one replaces (a growing group), otherwise null. */
type Listener = (entry: JournalEntry, replaced: JournalEntry | null) => void;
const listeners = new Set<Listener>();
const entries = signal<readonly JournalEntry[]>([], { name: "straightedge.journal" });

// --- Public API --------------------------------------------------------------

export const journal = {
  enable(options: JournalOptions = {}): void {
    enabled = true;
    max = options.max ?? 500;
    consoleListener?.();
    consoleListener = null;
    if (options.console === true) consoleListener = consoleSink();
  },

  disable(): void {
    enabled = false;
    consoleListener?.();
    consoleListener = null;
  },

  get isEnabled(): boolean {
    return enabled;
  },

  /** The entries, oldest first. Reactive: a component can display it. */
  entries: entries as ReadonlySignal<readonly JournalEntry[]>,

  /**
   * Called on every new entry, and every time a group grows (replaced = the previous
   * version of the group). Returns the unsubscribe function.
   */
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  clear(): void {
    entries.set([]);
    lastPublished = null;
  },

  /** An entry as lines of text (the first describes the call, the next ones the changes). */
  format: formatEntry,
};

// --- Internal hooks (used by action.ts, store.ts, task.ts) -------------------

export function beginEntry(label: string, meta: EntryMeta): OpenEntry | null {
  if (!enabled) return null;
  const entry: OpenEntry = {
    id: nextId++,
    parent: openEntries[openEntries.length - 1]?.id ?? null,
    time: Date.now(),
    startedAt: performance.now(),
    label,
    meta,
    changes: new Map(),
  };
  openEntries.push(entry);
  return entry;
}

export function endEntry(open: OpenEntry | null, exception?: unknown, hasException = false): void {
  if (open === null) return;
  const index = openEntries.lastIndexOf(open);
  if (index !== -1) openEntries.splice(index, 1);

  const changes: StateChange[] = [];
  for (const [state, change] of open.changes) {
    if (!Object.is(change.before, change.after)) changes.push({ state, ...change });
  }
  const { meta } = open;
  const entry: JournalEntry = {
    id: open.id,
    ...(open.parent !== null ? { parent: open.parent } : {}),
    time: open.time,
    kind: meta.kind,
    label: open.label,
    args: meta.args ?? [],
    ...("run" in meta ? { run: meta.run } : {}),
    ...("elapsedMs" in meta ? { elapsedMs: meta.elapsedMs } : {}),
    ...("result" in meta ? { result: meta.result } : {}),
    ...("error" in meta ? { error: meta.error } : {}),
    ...(hasException ? { exception } : {}),
    durationMs: performance.now() - open.startedAt,
    changes,
  };
  publish(entry);
}

/** An entry without an action (ignored task, discarded result). */
export function noteEntry(label: string, meta: EntryMeta): void {
  endEntry(beginEntry(label, meta));
}

/** Called on every state write. Several writes to the same state in one action merge. */
export function recordChange(state: string, before: unknown, after: unknown): void {
  const open = openEntries[openEntries.length - 1];
  if (open === undefined) return;
  const existing = open.changes.get(state);
  if (existing === undefined) open.changes.set(state, { before, after });
  else existing.after = after;
}

function publish(entry: JournalEntry): void {
  const current = entries.peek();
  const last = current[current.length - 1];
  const previous = lastPublished;
  lastPublished = { id: entry.id, time: entry.time };

  if (last !== undefined && previous !== null && canGroup(last, entry, previous)) {
    const grouped: JournalEntry = {
      ...last,
      args: entry.args,
      durationMs: last.durationMs + entry.durationMs,
      changes: last.changes.map((change, index) => ({ ...change, after: entry.changes[index]?.after })),
      repeated: (last.repeated ?? 1) + 1,
      spanMs: entry.time - last.time,
    };
    entries.set([...current.slice(0, -1), grouped]);
    for (const listener of listeners) listener(grouped, last);
    return;
  }

  // A nested entry (e.g. notify called by a task) ends before its parent:
  // it is still placed after it, in call order (= id order).
  const next = [...current];
  let position = next.length;
  while (position > 0 && (next[position - 1]?.id ?? 0) > entry.id) position -= 1;
  next.splice(position, 0, entry);
  entries.set(next.length > max ? next.slice(next.length - max) : next);
  for (const listener of listeners) listener(entry, null);
}

/** The grouping conditions (see the file header). */
function canGroup(last: JournalEntry, entry: JournalEntry, previous: { readonly id: number; readonly time: number }): boolean {
  const isPlainAction = (e: JournalEntry): boolean => e.kind === "action" && e.parent === undefined && !("exception" in e);
  return (
    isPlainAction(last) &&
    isPlainAction(entry) &&
    last.label === entry.label &&
    entry.id === previous.id + 1 && // nothing else in between, not even a nested call
    entry.time - previous.time <= GROUP_WINDOW_MS &&
    last.changes.length > 0 &&
    last.changes.length === entry.changes.length &&
    last.changes.every((change, index) => {
      const next = entry.changes[index];
      return (
        next !== undefined &&
        next.state === change.state &&
        isSimple(change.before) &&
        isSimple(next.after) &&
        Object.is(next.before, change.after)
      );
    })
  );
}

/** Text, number, boolean…: a value the last call replaces entirely. */
function isSimple(value: unknown): boolean {
  return value === null || (typeof value !== "object" && typeof value !== "function");
}

/**
 * Console output. An action is printed once its group is over (another event,
 * or GROUP_WINDOW_MS without a new call): one line per keystroke would flood the console.
 */
function consoleSink(): () => void {
  let pending: JournalEntry | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const print = (entry: JournalEntry): void => console.log(`[straightedge] ${formatEntry(entry).join("\n")}`);
  const flush = (): void => {
    clearTimeout(timer);
    if (pending !== null) print(pending);
    pending = null;
  };
  const unsubscribe = journal.subscribe((entry, replaced) => {
    if (replaced === null) flush();
    if (entry.kind === "action" && entry.parent === undefined) {
      pending = entry;
      clearTimeout(timer);
      timer = setTimeout(flush, GROUP_WINDOW_MS);
    } else {
      print(entry);
    }
  });
  return () => {
    flush();
    unsubscribe();
  };
}

// --- Formatting --------------------------------------------------------------

const MAX_TEXT = 40;
const MAX_OBJECT = 90;

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A full UUID adds nothing to a journal: its first 8 characters are enough. */
function shortenId(text: string): string {
  return UUID.test(text) ? `${text.slice(0, 8)}…` : text;
}

/** A value as short, readable text. */
export function describeValue(value: unknown, depth = 0): string {
  if (typeof value === "string") return JSON.stringify(truncate(shortenId(value), MAX_TEXT));
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  if (value === null || value === undefined) return String(value);
  if (typeof value === "function") return "function";
  if (value instanceof Error) return `Error(${JSON.stringify(truncate(value.message, 60))})`;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[empty]";
    return value.length === 1 ? "[1 item]" : `[${value.length} items]`;
  }
  if (typeof value === "object") {
    if (depth > 0) return "{…}";
    const fields = Object.entries(value).map(([key, field]) => `${key}: ${describeValue(field, depth + 1)}`);
    return truncate(`{ ${fields.join(", ")} }`, MAX_OBJECT);
  }
  return String(value);
}

function hasId(value: unknown): value is { readonly id: unknown } {
  return typeof value === "object" && value !== null && "id" in value;
}

function idText(id: unknown): string {
  return typeof id === "string" ? truncate(shortenId(id), 12) : String(id);
}

/** Beyond this many additions, summarize instead of listing every one. */
const MAX_DETAILED_ADDITIONS = 2;

/** What differs between two objects, field by field: { done: false → true }. null if nothing. */
function describeFieldChanges(before: object, after: object): string | null {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const parts: string[] = [];
  for (const key of keys) {
    const a = (before as Record<string, unknown>)[key];
    const b = (after as Record<string, unknown>)[key];
    if (!Object.is(a, b)) parts.push(`${key}: ${describeValue(a, 1)} → ${describeValue(b, 1)}`);
  }
  return parts.length === 0 ? null : `{ ${parts.join(", ")} }`;
}

/**
 * A change as text. For a list of objects with an id, describes the items
 * added (+), then changed (~), then removed (−), instead of "[3 items] → [4 items]".
 */
export function describeChange(before: unknown, after: unknown): string {
  if (Array.isArray(before) && Array.isArray(after) && [...before, ...after].every(hasId)) {
    const oldById = new Map(before.map((item: { id: unknown }) => [item.id, item]));
    const newById = new Map(after.map((item: { id: unknown }) => [item.id, item]));
    const parts: string[] = [];
    const added = [...newById].filter(([id]) => !oldById.has(id));
    if (added.length > MAX_DETAILED_ADDITIONS) {
      const ids = added.slice(0, 5).map(([id]) => idText(id));
      parts.push(`+ ${added.length} items (${ids.join(", ")}${added.length > 5 ? ", …" : ""})`);
    } else {
      for (const [, item] of added) parts.push(`+ ${describeValue(item)}`);
    }
    for (const [id, item] of newById) {
      const old = oldById.get(id);
      if (old !== undefined && old !== item) {
        const fields = describeFieldChanges(old, item);
        if (fields !== null) parts.push(`~ ${idText(id)} ${fields}`);
      }
    }
    for (const id of oldById.keys()) {
      if (!newById.has(id)) parts.push(`− ${idText(id)}`);
    }
    if (parts.length === 0) {
      const sameOrder = before.every((item: { id: unknown }, index) => item.id === (after[index] as { id: unknown } | undefined)?.id);
      return sameOrder && before.length === after.length ? "no net change" : "order changed";
    }
    return parts.join("; ");
  }
  if (Object.is(before, after)) return `${describeValue(after)} (no net change)`;
  return `${describeValue(before)} → ${describeValue(after)}`;
}

function repeatedText(entry: JournalEntry): string {
  if (entry.repeated === undefined) return "";
  const seconds = ((entry.spanMs ?? 0) / 1000).toFixed(1);
  return ` ×${entry.repeated} in ${seconds} s`;
}

function formatHeader(entry: JournalEntry): string {
  const args = entry.args.map((arg) => describeValue(arg)).join(", ");
  const run = entry.run === undefined ? "" : ` [run ${entry.run}]`;
  const after = entry.elapsedMs === undefined ? "" : ` after ${Math.round(entry.elapsedMs)} ms`;
  const prefix = `${entry.parent === undefined ? "" : "↳ "}#${entry.id} ${entry.label}`;
  switch (entry.kind) {
    case "action":
      return `${prefix}(${args})${repeatedText(entry)}`;
    case "task-start":
      return `${prefix}${run} ▶ start(${args})`;
    case "task-success":
      return `${prefix}${run} ✔ success${after}`;
    case "task-error":
      return `${prefix}${run} ✖ failure${after}: ${describeValue(entry.error)}`;
    case "task-cancel":
      return `${prefix} ■ cancelled`;
    case "task-ignored":
      return `${prefix} · call ignored (already running, concurrency "ignore")`;
    case "task-discarded":
      return `${prefix}${run} · result discarded${after} (run cancelled or superseded)`;
  }
}

export function formatEntry(entry: JournalEntry): string[] {
  const lines = [formatHeader(entry)];
  for (const change of entry.changes) {
    lines.push(`    ${change.state}: ${describeChange(change.before, change.after)}`);
  }
  if ("exception" in entry) lines.push(`    ⚠ exception: ${describeValue(entry.exception)}`);
  return lines;
}
