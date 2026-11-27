import { component, when } from "straightedge";
import { PRIORITIES, PRIORITY_LABELS } from "../../../shared/schemas.ts";
import type { Priority } from "../../../shared/schemas.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { filterStore } from "./filters.ts";
import type { PriorityFilter } from "./filters.ts";
import { styles } from "./styles.ts";

const { state, derived, actions } = filterStore;
const { Button, InlineSelect } = ui.exports;

const isPriority = (value: string): value is Priority => (PRIORITIES as readonly string[]).includes(value);

/** Assignee, priority, "only mine". Kept in a store: they are still set when you come back to the board. */
export const FilterBar = component({
  name: "FilterBar",
  reads: {
    assignee: state.assignee,
    priority: state.priority,
    onlyMine: state.onlyMine,
    active: derived.active,
    members: session.exports.members,
  },
  calls: {
    setAssignee: actions.setAssignee,
    setPriority: actions.setPriority,
    setOnlyMine: actions.setOnlyMine,
    clear: actions.clearFilters,
  },

  view: ({ read, call }, { shown, total }: { shown: () => number; total: () => number }) => (
    <div class={styles.filters} role="group" aria-label="Filters">
      <InlineSelect
        label="Assignee"
        value={() => read.assignee.get()}
        options={[
          { value: "anyone", label: "Anyone" },
          { value: "unassigned", label: "Unassigned" },
          ...read.members.peek().map((member) => ({ value: member.id, label: member.name })),
        ]}
        onChange={(value) => call.setAssignee(value)}
      />
      <InlineSelect
        label="Priority"
        value={() => read.priority.get()}
        options={[{ value: "any", label: "Any" }, ...PRIORITIES.map((priority) => ({ value: priority, label: PRIORITY_LABELS[priority] }))]}
        onChange={(value) => {
          const priority: PriorityFilter = isPriority(value) ? value : "any";
          call.setPriority(priority);
        }}
      />
      <label class={styles.check}>
        <input
          class={styles.checkbox}
          type="checkbox"
          checked={() => read.onlyMine.get()}
          onChange={(event) => call.setOnlyMine(event.currentTarget.checked)}
        />
        Only mine
      </label>
      {when(
        () => read.active.get(),
        () => (
          <Button size="small" variant="ghost" onClick={() => call.clear()}>
            Clear filters
          </Button>
        )
      )}
      <span class={styles.filterCount}>
        {() => (read.active.get() ? `${shown()} of ${total()} issues` : `${total()} issues`)}
      </span>
    </div>
  ),
});
