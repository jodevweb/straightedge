// Straightedge devtools: a live view of the journal, shipped with the framework.
//
//   import { JournalPanel } from "straightedge/devtools";   // here: "../../src/devtools.ts"
//   journal.enable();
//   mount(document.getElementById("devtools"), JournalPanel);
//
// This is a separate entry point, not part of src/index.ts: an app that never imports it does not ship it.
// The panel is self-contained (its own styles and colors, light and dark), so it does not depend on the app's CSS.

import { component } from "./component.ts";
import { el, each, when } from "./dom.ts";
import { journal } from "./journal.ts";
import type { JournalEntry } from "./journal.ts";
import { defineStyles } from "./styles.ts";
import type { ClassName } from "./styles.ts";

/** How many of the most recent entries the panel shows. */
const SHOWN = 20;

const muted = "light-dark(#6b665e, #9a948a)";
const line = "light-dark(#e7e3dc, #34312d)";

const styles = defineStyles("straightedge-devtools", {
  panel: {
    colorScheme: "light dark",
    width: "100%",
    maxWidth: "760px",
    margin: "0 auto",
    boxSizing: "border-box",
    background: "light-dark(#ffffff, #211f1d)",
    color: "light-dark(#1f1d1a, #ece8e1)",
    border: `1px solid ${line}`,
    borderRadius: "14px",
    padding: "16px 20px",
    font: "14px/1.5 system-ui, sans-serif",
  },
  header: { display: "flex", alignItems: "baseline", gap: "12px", marginBottom: "8px" },
  heading: { margin: "0", fontSize: "1rem" },
  count: { color: muted, fontSize: "0.85rem", flex: "1" },
  clear: {
    border: "0",
    background: "transparent",
    color: muted,
    textDecoration: "underline",
    padding: "0",
    font: "inherit",
    cursor: "pointer",
  },
  empty: { color: muted, padding: "12px 0", margin: "0" },
  list: { listStyle: "none", margin: "0", padding: "0" },
  entry: {
    font: '12.5px/1.5 ui-monospace, "Cascadia Code", Consolas, monospace',
    padding: "6px 0",
    borderTop: `1px solid ${line}`,
    overflowWrap: "anywhere",
  },
  head: {},
  headFailed: { color: "light-dark(#c0392b, #ef7a6c)" },
  headMuted: { color: muted },
  change: { color: muted, paddingLeft: "2ch" },
});

function headClass(entry: JournalEntry): ClassName {
  switch (entry.kind) {
    case "task-error":
      return styles.headFailed;
    case "task-discarded":
    case "task-ignored":
    case "task-cancel":
      return styles.headMuted;
    case "action":
    case "task-start":
    case "task-success":
      return styles.head;
  }
}

/** The journal, newest first. It reads the framework's journal, not a store: its contract is empty. */
export const JournalPanel = component({
  name: "JournalPanel",
  view: () => {
    const recent = (): readonly JournalEntry[] => journal.entries.get().slice(-SHOWN).reverse();

    return el(
      "section",
      { class: styles.panel, attrs: { "aria-label": "Straightedge journal" } },
      el(
        "header",
        { class: styles.header },
        el("h2", { class: styles.heading }, "Journal"),
        el("span", { class: styles.count }, () => `${journal.entries.get().length} entries`),
        el("button", { class: styles.clear, on: { click: () => journal.clear() } }, "Clear")
      ),
      when(
        () => !journal.isEnabled,
        () => el("p", { class: styles.empty }, "The journal is off. Call journal.enable() before mount()."),
        () =>
          when(
            () => journal.entries.get().length === 0,
            () => el("p", { class: styles.empty }, "Nothing yet. Use the app: every action shows up here."),
            () =>
              el(
                "ol",
                { class: styles.list },
                each(recent, {
                  key: (entry) => entry.id,
                  // Reactive: a group (×N) keeps its id but grows with every new call.
                  render: (entry) => {
                    const lines = (): readonly { readonly index: number; readonly text: string }[] =>
                      journal
                        .format(entry.get())
                        .slice(1)
                        .map((text, index) => ({ index, text: text.trim() }));
                    return el(
                      "li",
                      { class: styles.entry },
                      el("div", { class: () => headClass(entry.get()) }, () => journal.format(entry.get())[0] ?? ""),
                      each(lines, {
                        key: (item) => item.index,
                        render: (item) => el("div", { class: styles.change }, () => item.get().text),
                      })
                    );
                  },
                })
              )
          )
      )
    );
  },
});
