import { component, each, when } from "straightedge";
import type { ReadonlySignal } from "straightedge";
import { PRIORITIES, STATUSES, STATUS_LABELS } from "../../../shared/schemas.ts";
import type { Issue, Status } from "../../../shared/schemas.ts";
import { navigation } from "../navigation/index.ts";
import { ui } from "../ui/index.ts";
import { myIssuesStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, tasks } = myIssuesStore;
const { Link } = navigation.exports;
const { Card, EmptyState, PageHeader, PriorityBadge, Spinner, StatusBadge } = ui.exports;

/** Urgent first, then by reference. */
function byPriority(a: Issue, b: Issue): number {
  return PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority) || a.ref.localeCompare(b.ref, "en", { numeric: true });
}

export const MyIssueRow = component({
  name: "MyIssueRow",
  view: (_context, { issue, showStatus }: { issue: ReadonlySignal<Issue>; showStatus: boolean }) => (
    <li>
      <Link to={{ name: "issue", params: { ref: issue.peek().ref } }} class={styles.row}>
        <span class={styles.ref}>{issue.peek().ref}</span>
        <span class={styles.title}>{() => issue.get().title}</span>
        {showStatus ? <StatusBadge status={() => issue.get().status} /> : null}
        <PriorityBadge priority={() => issue.get().priority} />
      </Link>
    </li>
  ),
});

/** The overview's "Assigned to me": the most pressing few. */
export const MyIssueList = component({
  name: "MyIssueList",
  reads: { issues: state.issues, loadStatus: tasks.loadMine.status },
  calls: { load: tasks.loadMine.start },

  view: ({ read, call }, { limit }: { limit: number }) => {
    call.load();
    const shown = (): readonly Issue[] => [...read.issues.get()].sort(byPriority).slice(0, limit);
    return when(
      () => read.issues.get().length > 0,
      () => (
        <ul class={styles.list}>
          {each(shown, { key: (issue) => issue.id, render: (issue) => <MyIssueRow issue={issue} showStatus /> })}
        </ul>
      ),
      () =>
        when(
          () => read.loadStatus.get().phase === "running",
          () => <Spinner label="Loading your issues…" />,
          () => <EmptyState title="Nothing assigned to you.">Enjoy the calm.</EmptyState>
        )
    );
  },
});

/** /me: every open issue assigned to me, one card per status. */
export const MyIssuesPage = component({
  name: "MyIssuesPage",
  reads: { issues: state.issues, loadStatus: tasks.loadMine.status },
  calls: { load: tasks.loadMine.start },

  view: ({ read, call }) => {
    call.load();
    const inStatus = (status: Status) => (): readonly Issue[] =>
      read.issues.get().filter((issue) => issue.status === status).sort(byPriority);
    const open = STATUSES.filter((status) => status !== "done");
    return (
      <div>
        <PageHeader
          title="My issues"
          subtitle={() => {
            const count = read.issues.get().length;
            return count === 1 ? "1 open issue assigned to you, in every project." : `${count} open issues assigned to you, in every project.`;
          }}
        />
        {when(
          () => read.issues.get().length === 0 && read.loadStatus.get().phase === "running",
          () => <Spinner label="Loading your issues…" />,
          () => (
            <div class={styles.groups}>
              {open.map((status) => (
                <Card title={STATUS_LABELS[status]} actions={<span class={styles.count}>{() => inStatus(status)().length}</span>}>
                  {when(
                    () => inStatus(status)().length > 0,
                    () => (
                      <ul class={styles.list}>
                        {each(inStatus(status), { key: (issue) => issue.id, render: (issue) => <MyIssueRow issue={issue} showStatus={false} /> })}
                      </ul>
                    ),
                    () => <EmptyState title="None." />
                  )}
                </Card>
              ))}
            </div>
          )
        )}
      </div>
    );
  },
});
