import { component, connect, onCleanup } from "straightedge";
import { devApi, issuesApi, projectsApi } from "../../../shared/api.ts";
import { liveStore } from "./store.ts";
import type { Connection } from "./store.ts";
import { styles } from "./styles.ts";

const { state, actions, tasks } = liveStore;

const issues = connect(issuesApi);
const projects = connect(projectsApi);
const dev = connect(devApi);

/** How often the connection is checked: often while it is down, rarely while events flow. */
const CHECK_OFFLINE_MS = 3000;
const CHECK_LIVE_MS = 30_000;

const LABELS: Readonly<Record<Connection, string>> = { connecting: "Connecting…", live: "Live", offline: "Reconnecting…" };

/**
 * Listens to the server's live events for as long as it is on the page (the shell mounts it once signed in:
 * the event stream needs a session), and shows the connection state. Each event becomes one action of the
 * live store, which passes it to the stores that show it.
 */
export const LiveConnection = component({
  name: "LiveConnection",
  reads: { connection: state.connection },
  calls: {
    issueChanged: actions.issueChanged,
    commentAdded: actions.commentAdded,
    activityAdded: actions.activityAdded,
    chaosChanged: actions.chaosChanged,
    check: tasks.checkConnection.start,
  },

  view: ({ read, call }) => {
    const stops = [
      issues.on("issueChanged", (changed) => call.issueChanged(changed)),
      issues.on("commentAdded", (comment) => call.commentAdded(comment)),
      projects.on("activityAdded", (entry) => call.activityAdded(entry)),
      dev.on("chaosChanged", ({ mode }) => call.chaosChanged(mode)),
    ];
    call.check();

    let sinceCheckMs = 0;
    const timer = setInterval(() => {
      sinceCheckMs += CHECK_OFFLINE_MS;
      if (read.connection.peek() !== "live" || sinceCheckMs >= CHECK_LIVE_MS) {
        sinceCheckMs = 0;
        call.check();
      }
    }, CHECK_OFFLINE_MS);
    const onNetworkChange = (): void => call.check();
    globalThis.addEventListener("online", onNetworkChange);
    globalThis.addEventListener("offline", onNetworkChange);

    onCleanup(() => {
      for (const stop of stops) stop();
      clearInterval(timer);
      globalThis.removeEventListener("online", onNetworkChange);
      globalThis.removeEventListener("offline", onNetworkChange);
    });

    return (
      <span class={styles.status} role="status" title="Changes from other tabs arrive live">
        <span class={() => [styles.dot, styles[read.connection.get()]]} aria-hidden="true" />
        {() => LABELS[read.connection.get()]}
      </span>
    );
  },
});
