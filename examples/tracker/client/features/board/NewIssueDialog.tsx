import { component, defineForm, onMount } from "straightedge";
import { POINTS, PRIORITIES, PRIORITY_LABELS, STATUSES, STATUS_LABELS, issueDraft } from "../../../shared/schemas.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { boardStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, actions, tasks } = boardStore;
const { Button, Dialog, SelectField, TextAreaField, TextField } = ui.exports;

/** The same schema the server checks the request with (shared/schemas.ts): one rule, both sides. */
const newIssueForm = defineForm({
  name: "newIssueForm",
  schema: issueDraft,
  initial: { title: "", description: "", status: "todo", priority: "medium", points: "", assigneeId: "", due: "" },
});

const STATUS_OPTIONS = STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status] }));
const PRIORITY_OPTIONS = PRIORITIES.map((priority) => ({ value: priority, label: PRIORITY_LABELS[priority] }));
const POINT_OPTIONS = [{ value: "", label: "Not estimated" }, ...POINTS.map((points) => ({ value: String(points), label: `${points}` }))];

/**
 * "New issue" on a board. The form validates as you type (errors show once a field is left, or on submit);
 * the server validates again and its errors show in the same places.
 */
export const NewIssueDialog = component({
  name: "NewIssueDialog",
  reads: { createErrors: state.createErrors, createStatus: tasks.createIssue.status, members: session.exports.members },
  calls: { create: tasks.createIssue.start, close: actions.closeNewIssue },

  view: ({ read, call }, { projectId, projectName }: { projectId: string; projectName: string }) => {
    const form = newIssueForm.open({ serverErrors: () => read.createErrors.get() });
    const { title, description, status, priority, points, assigneeId, due } = form.fields;
    const creating = (): boolean => read.createStatus.get().phase === "running";
    const assigneeOptions = [{ value: "", label: "Unassigned" }, ...read.members.peek().map((member) => ({ value: member.id, label: member.name }))];

    const dialog = (
      <Dialog title={`New issue in ${projectName}`} onClose={() => call.close()}>
        <form class={styles.form} novalidate onSubmit={form.submit((values) => call.create({ projectId, ...values }))}>
          <TextField label="Title" field={title} placeholder="What needs to happen?" />
          <TextAreaField label="Description" field={description} placeholder="Context, steps, links… (optional)" />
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
          <p class={styles.formError} role="alert">
            {() => form.formError() ?? ""}
          </p>
          <div class={styles.formActions}>
            <span class={styles.hint}>Urgent issues need someone assigned.</span>
            <Button variant="ghost" onClick={() => call.close()}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={creating}>
              {() => (creating() ? "Creating…" : "Create issue")}
            </Button>
          </div>
        </form>
      </Dialog>
    );
    // Registered after the Dialog's own onMount (which opens it): the title gets the focus once it is open.
    onMount(() => document.getElementById(title.id)?.focus());
    return dialog;
  },
});
