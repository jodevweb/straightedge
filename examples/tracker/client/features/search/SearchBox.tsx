import { component, each, when } from "straightedge";
import { navigation } from "../navigation/index.ts";
import { ui } from "../ui/index.ts";
import { searchStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, actions, tasks } = searchStore;
const { Link } = navigation.exports;
const { StatusBadge } = ui.exports;

const LIST_ID = "search-results";
const optionId = (issueId: string): string => `search-result-${issueId}`;

/**
 * The header's search box. Typing searches (each keystroke cancels the previous search: "restart");
 * ↑ / ↓ pick a result, Enter opens it, Escape closes the list. Results are links: Ctrl+click opens a tab.
 * Open / highlighted are local state: they only concern this box, and die with it.
 */
export const SearchBox = component({
  name: "SearchBox",
  reads: { query: state.query, results: state.results, searchStatus: tasks.search.status },
  calls: { search: tasks.search.start, cancel: tasks.search.cancel, clear: actions.clearSearch, go: navigation.exports.go },
  local: { open: false, active: -1 },
  actions: ({ local }) => ({
    close() {
      if (local.open.peek()) local.open.set(false);
      if (local.active.peek() !== -1) local.active.set(-1);
    },
  }),

  view: ({ read, call, local }) => {
    const results = () => read.results.get();
    const done = (): void => {
      call.close();
      call.cancel();
      call.clear();
    };
    const openResult = (index: number): void => {
      const result = read.results.peek()[index];
      if (result === undefined) return;
      done();
      call.go({ name: "issue", params: { ref: result.ref } });
    };

    return (
      <div
        class={styles.box}
        onFocusout={(event) => {
          // Focus left the box (not just moved to a result link): close the list.
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) call.close();
        }}
      >
        <span class={styles.icon} aria-hidden="true">
          ⌕
        </span>
        <input
          class={styles.input}
          type="search"
          placeholder="Search issues"
          role="combobox"
          aria-label="Search issues"
          aria-autocomplete="list"
          aria-controls={LIST_ID}
          aria-expanded={() => (local.open.get() ? "true" : "false")}
          aria-activedescendant={() => {
            const result = results()[local.active.get()];
            return result === undefined ? null : optionId(result.id);
          }}
          attrs={{ autocomplete: "off", spellcheck: "false" }}
          value={() => read.query.get()}
          onInput={(event) => {
            const query = event.currentTarget.value;
            if (query.trim() === "") {
              call.cancel();
              call.clear();
              call.close();
            } else {
              if (!local.open.peek()) local.open.set(true);
              if (local.active.peek() !== -1) local.active.set(-1); // new results: nothing picked yet
              call.search({ query });
            }
          }}
          onKeydown={(event) => {
            const count = read.results.peek().length;
            if (event.key === "ArrowDown" && count > 0) {
              event.preventDefault();
              local.open.set(true);
              local.active.update((index) => Math.min(index + 1, count - 1));
            } else if (event.key === "ArrowUp" && count > 0) {
              event.preventDefault();
              local.active.update((index) => Math.max(index - 1, 0));
            } else if (event.key === "Enter" && local.open.peek()) {
              event.preventDefault();
              openResult(Math.max(local.active.peek(), 0));
            } else if (event.key === "Escape") {
              if (local.open.peek()) call.close();
              else done();
            }
          }}
        />
        <kbd class={styles.kbd} aria-hidden="true">
          ↵
        </kbd>
        {when(
          () => local.open.get() && read.query.get().trim() !== "",
          () => (
            <div class={styles.panel}>
              <ul class={styles.list} id={LIST_ID} role="listbox" aria-label="Search results">
                {each(results, {
                  key: (issue) => issue.id,
                  render: (issue) => (
                    <li
                      class={styles.option}
                      id={optionId(issue.peek().id)}
                      role="option"
                      aria-selected={() => (results()[local.active.get()]?.id === issue.get().id ? "true" : "false")}
                      onClick={() => done()} // after the link's own click, which navigates
                    >
                      <Link to={{ name: "issue", params: { ref: issue.peek().ref } }} class={styles.link}>
                        <span class={styles.ref}>{issue.peek().ref}</span>
                        <span class={styles.title}>{() => issue.get().title}</span>
                        <StatusBadge status={() => issue.get().status} />
                      </Link>
                    </li>
                  ),
                })}
              </ul>
              {when(
                () => results().length === 0,
                () => (
                  <p class={styles.note} role="status">
                    {() => (read.searchStatus.get().phase === "running" ? "Searching…" : "No issue matches.")}
                  </p>
                )
              )}
            </div>
          )
        )}
      </div>
    );
  },
});
