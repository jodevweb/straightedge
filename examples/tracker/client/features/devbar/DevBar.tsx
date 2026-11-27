import { catchErrors, component, journal, when } from "straightedge";
import type { Child } from "straightedge";
import { JournalPanel } from "straightedge/devtools";
import { ui } from "../ui/index.ts";
import { devStore } from "./store.ts";
import type { ChaosMode } from "./store.ts";
import { styles } from "./styles.ts";

const { state, actions, tasks } = devStore;
const { Button } = ui.exports;

const MODES: readonly { readonly mode: ChaosMode; readonly label: string; readonly hint: string }[] = [
  { mode: "off", label: "Off", hint: "The server behaves." },
  { mode: "flaky", label: "Flaky", hint: "Every change waits 600 ms, 30% of them fail." },
  { mode: "down", label: "Down", hint: "Every change fails." },
];

/** Off / Flaky / Down. The mode is the server's: every open tab shows the same one. */
export const ChaosSwitch = component({
  name: "ChaosSwitch",
  reads: { chaos: state.chaos },
  calls: { setChaos: tasks.setChaos.start },

  view: ({ read, call }) => (
    <div class={styles.group} role="group" aria-label="Chaos mode">
      <span class={styles.groupLabel}>Chaos</span>
      <div class={styles.segmented}>
        {MODES.map(({ mode, label, hint }) => (
          <button
            type="button"
            class={[styles.segment, mode === "down" && styles.segmentDanger, mode === "flaky" && styles.segmentWarning]}
            title={hint}
            aria-pressed={() => (read.chaos.get() === mode ? "true" : "false")}
            onClick={() => {
              const previous = read.chaos.peek();
              if (previous !== mode) call.setChaos({ mode, previous });
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  ),
});

/**
 * A small widget that can crash on purpose: "Break a widget" makes its rendering throw. catchErrors (in DevBar)
 * shows a fallback instead of breaking the page; Retry repairs it and renders it again.
 */
export const JournalCounter = component({
  name: "JournalCounter",
  reads: { broken: state.widgetBroken },
  view: ({ read }) => (
    <span class={styles.widget} title="Entries recorded by the journal">
      {() => {
        if (read.broken.get()) throw new Error("JournalCounter crashed on purpose (dev bar: Break a widget).");
        const count = journal.entries.get().length;
        return count === 1 ? "1 journal entry" : `${count} journal entries`;
      }}
    </span>
  ),
});

/** The footer of the demo. `status` is the live connection indicator, placed by the shell. */
export const DevBar = component({
  name: "DevBar",
  reads: { broken: state.widgetBroken },
  calls: { breakWidget: actions.breakWidget, repairWidget: actions.repairWidget },
  local: { journalOpen: false },

  view: ({ read, call, local }, { status }: { status: Child }) => (
      <footer aria-label="Developer tools">
        {when(
          () => local.journalOpen.get(),
          () => (
            <div class={styles.drawer}>
              <JournalPanel />
            </div>
          )
        )}
        <div class={styles.bar}>
          <span class={styles.tag}>Dev</span>
          <ChaosSwitch />
          <Button size="small" variant="ghost" pressed={() => local.journalOpen.get()} onClick={() => local.journalOpen.update((open) => !open)}>
            Journal
          </Button>
          {catchErrors(
            () => <JournalCounter />,
            (_error, retry) => (
              <span class={styles.crashed} role="alert">
                Widget crashed
                <Button
                  size="small"
                  variant="ghost"
                  onClick={() => {
                    call.repairWidget();
                    retry();
                  }}
                >
                  Retry
                </Button>
              </span>
            )
          )}
          <Button size="small" variant="ghost" disabled={() => read.broken.get()} onClick={() => call.breakWidget()}>
            Break a widget
          </Button>
          <span class={styles.spacer} />
          {status}
        </div>
      </footer>
  ),
});
