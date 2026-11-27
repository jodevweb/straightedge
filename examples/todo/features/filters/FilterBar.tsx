import { component } from "straightedge";
import { filterStore, FILTERS } from "./store.ts";
import type { Filter } from "./store.ts";
import { styles } from "./styles.ts";

const { state, actions } = filterStore;

/** One filter button. Private: other features use FilterBar. */
export const FilterButton = component({
  name: "FilterButton",
  reads: { current: state.filter },
  calls: { select: actions.setFilter },

  view: ({ read, call }, { filter }: { filter: Filter }) => (
    <button
      class={() => [styles.button, read.current.get() === filter && styles.active]}
      onClick={() => call.select(filter)}
    >
      {filter}
    </button>
  ),
});

export const FilterBar = component({
  name: "FilterBar",
  view: () => (
    <nav class={styles.bar}>
      {FILTERS.map((filter) => (
        <FilterButton filter={filter} />
      ))}
    </nav>
  ),
});
