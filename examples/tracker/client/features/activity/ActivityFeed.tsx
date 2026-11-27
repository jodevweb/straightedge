import { component, each, when } from "straightedge";
import type { ReadonlySignal } from "straightedge";
import { STATUS_LABELS } from "../../../shared/schemas.ts";
import type { Activity } from "../../../shared/schemas.ts";
import { navigation } from "../navigation/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { activityStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, tasks } = activityStore;
const { Link } = navigation.exports;
const { Avatar, EmptyState, Spinner } = ui.exports;

const VERBS: Readonly<Record<Activity["kind"], string>> = {
  created: "created",
  updated: "edited",
  moved: "moved",
  commented: "commented on",
  deleted: "deleted",
};

/** "14:05" today, "Nov 3" before. */
function timeOf(iso: string): string {
  const date = new Date(iso);
  const today = new Date().toDateString() === date.toDateString();
  return today
    ? date.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false })
    : date.toLocaleDateString("en", { month: "short", day: "numeric" });
}

export const ActivityItem = component({
  name: "ActivityItem",
  reads: { members: session.exports.members },
  view: ({ read }, { entry }: { entry: ReadonlySignal<Activity> }) => {
    const actor = () => read.members.get().find((member) => member.id === entry.get().actorId);
    return (
      <li class={styles.item}>
        <Avatar member={actor} size="small" />
        <p class={styles.text}>
          <span class={styles.actor}>{() => actor()?.name ?? "Someone"}</span> {() => VERBS[entry.get().kind]}{" "}
          <Link to={{ name: "issue", params: { ref: entry.peek().issueRef } }} class={styles.ref}>
            {entry.peek().issueRef}
          </Link>{" "}
          <span class={styles.title}>{() => entry.get().issueTitle}</span>
          {() => {
            const { kind, status } = entry.get();
            return kind === "moved" && status !== undefined ? ` to ${STATUS_LABELS[status]}` : "";
          }}
        </p>
        <time class={styles.time} attrs={{ datetime: entry.peek().at }}>
          {timeOf(entry.peek().at)}
        </time>
      </li>
    );
  },
});

/** What the team just did, live: a change in any tab shows up here at once. */
export const ActivityFeed = component({
  name: "ActivityFeed",
  reads: { entries: state.entries, loadStatus: tasks.loadActivity.status },
  calls: { load: tasks.loadActivity.start },

  view: ({ read, call }) => {
    if (read.loadStatus.peek().phase === "idle") call.load(); // later, live events keep it current
    return when(
      () => read.entries.get().length > 0,
      () => (
        <ol class={styles.list} aria-label="Recent activity">
          {each(() => read.entries.get(), { key: (entry) => entry.id, render: (entry) => <ActivityItem entry={entry} /> })}
        </ol>
      ),
      () =>
        when(
          () => read.loadStatus.get().phase === "running",
          () => <Spinner label="Loading activity…" />,
          () => <EmptyState title="Nothing happened yet.">Changes from every tab appear here, live.</EmptyState>
        )
    );
  },
});

