import { component, when, onMount } from "straightedge";
import type { ReadonlySignal } from "straightedge";
import { navigation } from "../../navigation/index.ts";
import { todoStore } from "../store.ts";
import type { Todo } from "../store.ts";
import { styles } from "../styles.ts";

const { actions, tasks } = todoStore;
const { Link } = navigation.exports;

/**
 * One row of the list. Private to the feature.
 * Double-click the title to edit it in place. Enter or click elsewhere saves. Escape cancels.
 * "Editing" only concerns this row, and goes away with it: it is local state.
 */
export const TodoItem = component({
  name: "TodoItem",
  calls: { toggle: actions.toggleTodo, remove: actions.removeTodo, rename: tasks.renameTodo.start },
  local: { editing: false, draft: "" },
  actions: ({ local }) => ({
    // Two values change together: one named action, one journal entry.
    startEditing(title: string) {
      local.editing.set(true);
      local.draft.set(title);
    },
  }),

  view: ({ call, local }, { todo }: { todo: ReadonlySignal<Todo> }) => {
    const save = (): void => {
      if (!local.editing.peek()) return; // already saved (Enter, then focus lost)
      const current = todo.peek();
      const title = local.draft.peek().trim();
      local.editing.set(false);
      if (title !== "" && title !== current.title) call.rename({ id: current.id, title, previous: current.title });
    };

    const editor = (): Node => {
      const input = (
        <input
          class={styles.editInput}
          value={() => local.draft.get()}
          aria-label="New title"
          onInput={(event) => local.draft.set(event.currentTarget.value)}
          onKeydown={(event) => {
            if (event.key === "Enter") save();
            if (event.key === "Escape") local.editing.set(false);
          }}
          onBlur={() => save()}
        />
      ) as HTMLInputElement; // JSX gives a Node; this one is an <input>, focused below
      onMount(() => input.focus()); // runs once the field is in the page
      return input;
    };

    const title = (): Node => (
      <span
        class={() => [styles.title, todo.get().done && styles.titleDone, todo.get().syncing && styles.titleSyncing]}
        title="Double-click to edit"
        onDblclick={() => {
          if (!todo.peek().syncing) call.startEditing(todo.peek().title);
        }}
      >
        {() => todo.get().title}
      </span>
    );

    return (
      <li class={styles.item}>
        <input
          type="checkbox"
          checked={() => todo.get().done}
          disabled={() => todo.get().syncing}
          aria-label={() => `Mark "${todo.get().title}" as done`}
          onChange={() => call.toggle(todo.peek().id)}
        />
        {when(() => local.editing.get(), editor, title)}
        <span class={styles.badge}>{() => (todo.get().syncing ? "saving…" : "")}</span>
        <Link to={{ name: "task", params: { id: todo.peek().id } }} class={styles.detailsLink}>
          Details
        </Link>
        <button
          class={styles.remove}
          disabled={() => todo.get().syncing}
          aria-label="Delete"
          onClick={() => call.remove(todo.peek().id)}
        >
          ×
        </button>
      </li>
    );
  },
});
