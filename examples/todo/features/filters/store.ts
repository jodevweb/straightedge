// The active filter. This feature knows no other feature.

import { defineStore } from "straightedge";

export type Filter = "all" | "active" | "done";
export const FILTERS: readonly Filter[] = ["all", "active", "done"];

interface FilterState {
  filter: Filter;
}

const initialState: FilterState = { filter: "all" };

export const filterStore = defineStore({
  name: "filters",
  state: initialState,
  actions: ({ state }) => ({
    setFilter(filter: Filter) {
      state.filter.set(filter);
    },
  }),
});
