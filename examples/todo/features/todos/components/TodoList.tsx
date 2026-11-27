import { component, when, each } from "straightedge";
import { ui } from "../../ui/index.ts";
import { todoStore } from "../store.ts";
import { styles } from "../styles.ts";
import { TodoItem } from "./TodoItem.tsx";

const { derived, tasks } = todoStore;
const { EmptyState } = ui.exports;

export const TodoList = component({
  name: "TodoList",
  reads: { loadStatus: tasks.loadTodos.status, visibleTodos: derived.visibleTodos },
  calls: { load: tasks.loadTodos.start },

  view: ({ read, call }) => {
    // First visit only: coming back to the list (or arriving from a task page) keeps what is loaded.
    if (read.loadStatus.peek().phase === "idle") call.load();

    return when(
      () => read.loadStatus.get().phase === "running",
      () => <EmptyState text="Loading…" />,
      () =>
        when(
          () => read.visibleTodos.get().length === 0,
          () => <EmptyState text="Nothing here." />,
          () => (
            <ul class={styles.list}>
              {each(() => read.visibleTodos.get(), {
                key: (todo) => todo.id,
                render: (todo) => <TodoItem todo={todo} />,
              })}
            </ul>
          )
        )
    );
  },
});
