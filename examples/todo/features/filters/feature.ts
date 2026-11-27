import { defineFeature } from "straightedge";
import { filterStore } from "./store.ts";
import { FilterBar, FilterButton } from "./FilterBar.tsx";

export const filters = defineFeature({
  name: "filters",
  stores: [filterStore],
  components: [FilterBar, FilterButton],
  exports: {
    /** The active filter, read-only. */
    filter: filterStore.state.filter,
    FilterBar,
  },
});
