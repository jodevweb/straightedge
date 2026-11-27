import { ApiError, component, each, when } from "straightedge";
import { PRIORITIES, STATUSES, STATUS_LABELS } from "../../../shared/schemas.ts";
import type { Issue, Status } from "../../../shared/schemas.ts";
import { navigation } from "../navigation/index.ts";
import { projects } from "../projects/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { FilterBar } from "./FilterBar.tsx";
import { filterStore, passes } from "./filters.ts";
import { IssueCard } from "./IssueCard.tsx";
import { NewIssueDialog } from "./NewIssueDialog.tsx";
import { boardStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, actions, tasks } = boardStore;
const { Link } = navigation.exports;
const { Button, EmptyState, PageHeader, Spinner } = ui.exports;

/** Urgent first, then by number (WEB-2 before WEB-10). */
function byPriority(a: Issue, b: Issue): number {
  return PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority) || a.ref.localeCompare(b.ref, "en", { numeric: true });
}

/** /projects/:key — the project's issues in four columns, filtered. */
export const BoardPage = component({
  name: "BoardPage",
  reads: {
    boards: state.boards,
    newIssueFor: state.newIssueFor,
    loadStatus: tasks.loadBoard.status,
    filters: filterStore.derived.filters,
    projects: projects.exports.projects,
    me: session.exports.me,
  },
  calls: { load: tasks.loadBoard.start, openNewIssue: actions.openNewIssue },
  // The card just moved with the keyboard: it takes the focus again in its new column.
  local: { focusId: "" },

  view: ({ read, call, local }, { projectKey }: { projectKey: string }) => {
    call.load({ projectKey }); // every visit; a board already loaded stays on screen meanwhile

    const project = () => read.projects.get().find((candidate) => candidate.key === projectKey);
    const all = (): readonly Issue[] => read.boards.get()[projectKey] ?? [];
    const visible = (): readonly Issue[] => {
      const filters = read.filters.get();
      const meId = read.me.get()?.id;
      return all().filter((issue) => passes(issue, filters, meId));
    };
    const inColumn = (status: Status) => (): readonly Issue[] => visible().filter((issue) => issue.status === status).sort(byPriority);
    const notFound = (): boolean => {
      const status = read.loadStatus.get();
      return status.phase === "error" && status.error instanceof ApiError && status.error.status === 404 && all().length === 0;
    };

    const column = (status: Status) => (
      <section class={styles.column} aria-label={STATUS_LABELS[status]}>
        <header class={styles.columnHeader}>
          <h2 class={styles.columnTitle}>{STATUS_LABELS[status]}</h2>
          <span class={styles.columnCount}>{() => inColumn(status)().length}</span>
        </header>
        <ul class={styles.cards}>
          {each(inColumn(status), {
            key: (issue) => issue.id,
            render: (issue) => (
              <IssueCard
                issue={issue}
                onKeyboardMove={(id) => local.focusId.set(id)}
                takesFocus={() => local.focusId.peek() === issue.peek().id}
              />
            ),
          })}
        </ul>
        {when(
          () => inColumn(status)().length === 0,
          () => <p class={styles.columnEmpty}>{() => (all().length === 0 ? "No issues yet." : "Nothing here.")}</p>
        )}
      </section>
    );

    return when(
      notFound,
      () => (
        <EmptyState title={`There is no project ${projectKey}.`}>
          <Link to={{ name: "overview" }}>Back to the overview</Link>
        </EmptyState>
      ),
      () => (
        <div>
          <PageHeader
            eyebrow={projectKey}
            title={() => project()?.name ?? projectKey}
            subtitle={() => project()?.description ?? ""}
            actions={
              <Button variant="primary" disabled={() => project() === undefined} onClick={() => call.openNewIssue(projectKey)}>
                New issue
              </Button>
            }
          />
          <FilterBar shown={() => visible().length} total={() => all().length} />
          {when(
            () => all().length === 0 && read.loadStatus.get().phase === "running",
            () => <Spinner label="Loading the board…" />,
            () => <div class={styles.columns}>{STATUSES.map(column)}</div>
          )}
          {when(
            () => read.newIssueFor.get() === projectKey && project() !== undefined,
            () => {
              const current = project();
              return current === undefined ? null : <NewIssueDialog projectId={current.id} projectName={current.name} />;
            }
          )}
        </div>
      )
    );
  },
});
