// The board's filters. A store, not local state: they survive going to an issue and back (and a dev reload).

import { defineStore } from "straightedge";
import type { Issue, Priority } from "../../../shared/schemas.ts";

/** "anyone", "unassigned", or a member id. */
export type AssigneeFilter = string;
export type PriorityFilter = Priority | "any";

export interface Filters {
  readonly assignee: AssigneeFilter;
  readonly priority: PriorityFilter;
  readonly onlyMine: boolean;
}

interface FilterState {
  assignee: AssigneeFilter;
  priority: PriorityFilter;
  onlyMine: boolean;
}

const initialState: FilterState = { assignee: "anyone", priority: "any", onlyMine: false };

export const filterStore = defineStore({
  name: "boardFilters",
  state: initialState,

  derived: (state) => ({
    filters: (): Filters => ({ assignee: state.assignee.get(), priority: state.priority.get(), onlyMine: state.onlyMine.get() }),
    active: () => state.assignee.get() !== "anyone" || state.priority.get() !== "any" || state.onlyMine.get(),
  }),

  actions: ({ state }) => ({
    setAssignee(assignee: AssigneeFilter) {
      state.assignee.set(assignee);
    },
    setPriority(priority: PriorityFilter) {
      state.priority.set(priority);
    },
    setOnlyMine(onlyMine: boolean) {
      state.onlyMine.set(onlyMine);
    },
    clearFilters() {
      state.assignee.set("anyone");
      state.priority.set("any");
      state.onlyMine.set(false);
    },
  }),
});

/** Does the issue pass every filter? meId: the signed-in member, for "only mine". */
export function passes(issue: Issue, filters: Filters, meId: string | undefined): boolean {
  if (filters.onlyMine && issue.assigneeId !== meId) return false;
  if (filters.priority !== "any" && issue.priority !== filters.priority) return false;
  if (filters.assignee === "unassigned") return issue.assigneeId === undefined;
  return filters.assignee === "anyone" || issue.assigneeId === filters.assignee;
}
