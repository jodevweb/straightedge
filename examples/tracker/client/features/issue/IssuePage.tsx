import { ApiError, component, each, when } from "straightedge";
import type { Issue } from "../../../shared/schemas.ts";
import { navigation } from "../navigation/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { Comments, dateTime } from "./Comments.tsx";
import { IssueEditor } from "./IssueEditor.tsx";
import { issueStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, tasks } = issueStore;
const { Link } = navigation.exports;
const { Avatar, Card, EmptyState, PageHeader, PriorityBadge, Spinner, StatusBadge } = ui.exports;

/** The latest version, live: what the team sees right now (the form may hold an older one). */
export const IssueDetails = component({
  name: "IssueDetails",
  reads: { members: session.exports.members },
  view: ({ read }, { issue }: { issue: () => Issue }) => {
    const member = (id: () => string | undefined) => () => read.members.get().find((candidate) => candidate.id === id());
    const assignee = member(() => issue().assigneeId);
    const creator = member(() => issue().createdBy);
    return (
      <dl class={styles.details}>
        <dt class={styles.term}>Status</dt>
        <dd class={styles.value}>
          <StatusBadge status={() => issue().status} />
        </dd>
        <dt class={styles.term}>Priority</dt>
        <dd class={styles.value}>
          <PriorityBadge priority={() => issue().priority} />
        </dd>
        <dt class={styles.term}>Assignee</dt>
        <dd class={styles.value}>
          <Avatar member={assignee} size="small" />
          {() => assignee()?.name ?? "Unassigned"}
        </dd>
        <dt class={styles.term}>Points</dt>
        <dd class={styles.value}>{() => issue().points ?? "—"}</dd>
        <dt class={styles.term}>Due</dt>
        <dd class={styles.value}>{() => issue().due ?? "—"}</dd>
        <dt class={styles.term}>Created by</dt>
        <dd class={styles.value}>
          <Avatar member={creator} size="small" />
          {() => creator()?.name ?? "Someone"}
        </dd>
        <dt class={styles.term}>Created</dt>
        <dd class={styles.value}>{() => dateTime(issue().createdAt)}</dd>
        <dt class={styles.term}>Updated</dt>
        <dd class={styles.value}>{() => dateTime(issue().updatedAt)}</dd>
        <dt class={styles.term}>Version</dt>
        <dd class={styles.value}>{() => issue().version}</dd>
      </dl>
    );
  },
});

/** /issues/:ref — edit the issue, discuss it, see who did what. */
export const IssuePage = component({
  name: "IssuePage",
  reads: { issue: state.issue, base: state.base, loadStatus: tasks.loadIssue.status },
  calls: { load: tasks.loadIssue.start },

  view: ({ read, call }, { issueRef }: { issueRef: string }) => {
    call.load({ ref: issueRef });
    const missing = (): boolean => {
      const status = read.loadStatus.get();
      return status.phase === "error" && status.error instanceof ApiError && status.error.status === 404;
    };
    const projectKey = issueRef.slice(0, issueRef.indexOf("-"));

    return when(
      () => read.issue.get()?.ref === issueRef,
      () => {
        const loaded = read.issue.peek();
        if (loaded === null) return null;
        // The latest version; the one this branch opened with covers the instant before the branch goes away.
        const issue = (): Issue => read.issue.get() ?? loaded;
        return (
          <div>
            <PageHeader
              eyebrow={
                <span class={styles.crumbs}>
                  <Link to={{ name: "board", params: { key: projectKey } }} class={styles.crumbLink}>
                    {projectKey} board
                  </Link>
                  <span aria-hidden="true">/</span>
                  <span class={styles.ref}>{issueRef}</span>
                </span>
              }
              title={() => issue().title}
              actions={<StatusBadge status={() => issue().status} />}
            />
            <div class={styles.layout}>
              <div class={styles.main}>
                <Card title="Edit">
                  {/* One item keyed by the base version: a new base (load, Reload, save) builds a fresh form. */}
                  {each(() => {
                    const base = read.base.get();
                    return base === null ? [] : [base];
                  }, { key: (base) => base.version, render: (base) => <IssueEditor base={base.peek()} /> })}
                </Card>
                <Card title="Comments">
                  <Comments issueId={issue().id} />
                </Card>
              </div>
              <Card title="Details">
                <IssueDetails issue={issue} />
              </Card>
            </div>
          </div>
        );
      },
      () =>
        when(
          missing,
          () => (
            <EmptyState title={`There is no issue ${issueRef}.`}>
              <Link to={{ name: "overview" }}>Back to the overview</Link>
            </EmptyState>
          ),
          () => <Spinner label={`Loading ${issueRef}…`} />
        )
    );
  },
});
