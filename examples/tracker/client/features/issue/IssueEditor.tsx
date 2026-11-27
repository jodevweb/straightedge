import { component, defineForm, when } from "straightedge";
import { POINTS, PRIORITIES, PRIORITY_LABELS, STATUSES, STATUS_LABELS, issueDraft } from "../../../shared/schemas.ts";
import type { Issue } from "../../../shared/schemas.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { issueStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, tasks } = issueStore;
const { Badge, Button, SelectField, TextAreaField, TextField } = ui.exports;

/** The shared draft schema: the server validates the update with the same rules (plus id and version). */
const issueForm = defineForm({
  name: "issueForm",
  schema: issueDraft,
  initial: { title: "", description: "", status: "todo", priority: "medium", points: "", assigneeId: "", due: "" },
});

const STATUS_OPTIONS = STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status] }));
const PRIORITY_OPTIONS = PRIORITIES.map((priority) => ({ value: priority, label: PRIORITY_LABELS[priority] }));
const POINT_OPTIONS = [{ value: "", label: "Not estimated" }, ...POINTS.map((points) => ({ value: String(points), label: `${points}` }))];

/**
 * The edit form, opened on one version of the issue (`base`). The page builds a new editor when the base
 * changes (load, Reload, a successful save): live updates never overwrite what the user is typing.
 */
export const IssueEditor = component({
  name: "IssueEditor",
  reads: {
    issue: state.issue,
    saveFailure: state.saveFailure,
    saveStatus: tasks.saveIssue.status,
    members: session.exports.members,
  },
  calls: { save: tasks.saveIssue.start, reload: tasks.loadIssue.start },

  view: ({ read, call }, { base }: { base: Issue }) => {
    const form = issueForm.open({
      initial: {
        title: base.title,
        description: base.description,
        status: base.status,
        priority: base.priority,
        points: base.points === undefined ? "" : String(base.points),
        assigneeId: base.assigneeId ?? "",
        due: base.due ?? "",
      },
      serverErrors: () => read.saveFailure.get()?.errors ?? {},
    });
    const { title, description, status, priority, points, assigneeId, due } = form.fields;
    const saving = (): boolean => read.saveStatus.get().phase === "running";
    const changedElsewhere = (): boolean => (read.issue.get()?.version ?? base.version) !== base.version;
    const assigneeOptions = [{ value: "", label: "Unassigned" }, ...read.members.peek().map((member) => ({ value: member.id, label: member.name }))];
    const reload = (): void => call.reload({ ref: base.ref });

    return (
      <form
        class={styles.form}
        novalidate
        aria-label={`Edit ${base.ref}`}
        onSubmit={form.submit((values) => call.save({ id: base.id, version: base.version, ...values }))}
      >
        <TextField label="Title" field={title} />
        <TextAreaField label="Description" field={description} />
        <div class={styles.row}>
          <SelectField label="Status" field={status} options={STATUS_OPTIONS} />
          <SelectField label="Priority" field={priority} options={PRIORITY_OPTIONS} />
        </div>
        <div class={styles.row}>
          <SelectField label="Assignee" field={assigneeId} options={assigneeOptions} />
          <SelectField label="Points" field={points} options={POINT_OPTIONS} />
        </div>
        <div class={styles.row}>
          <TextField label="Due date" field={due} />
        </div>
        {when(
          () => form.formError() !== undefined,
          () => (
            <div class={styles.formError} role="alert">
              <span>{() => form.formError() ?? ""}</span>
              {when(
                () => read.saveFailure.get()?.conflict === true,
                () => (
                  <Button size="small" onClick={reload}>
                    Reload
                  </Button>
                )
              )}
            </div>
          ),
          () =>
            when(
              changedElsewhere,
              () => (
                <p class={styles.stale} role="status">
                  This issue changed since you opened it: saving now will be refused.{" "}
                  <Button size="small" variant="ghost" onClick={reload}>
                    Reload
                  </Button>
                </p>
              )
            )
        )}
        <div class={styles.formActions}>
          <span class={styles.formState}>
            {when(
              () => form.dirty(),
              () => (
                <Badge tone="warning" dot>
                  Unsaved changes
                </Badge>
              ),
              () => <span>{`Version ${base.version}`}</span>
            )}
          </span>
          <Button variant="ghost" disabled={() => !form.dirty() || saving()} onClick={() => form.reset()}>
            Discard
          </Button>
          <Button variant="primary" type="submit" disabled={() => !form.valid() || !form.dirty() || saving()}>
            {() => (saving() ? "Saving…" : "Save")}
          </Button>
        </div>
      </form>
    );
  },
});
