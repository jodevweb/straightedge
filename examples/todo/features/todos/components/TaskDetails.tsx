import { component, when } from "straightedge";
import { navigation } from "../../navigation/index.ts";
import { todoStore } from "../store.ts";
import { styles } from "../styles.ts";

const { state, actions, tasks } = todoStore;
const { Link } = navigation.exports;

/** The page of one task (/tasks/:id). The id comes from the URL. */
export const TaskDetails = component({
  name: "TaskDetails",
  reads: { todos: state.todos, loadStatus: tasks.loadTodos.status },
  calls: { toggle: actions.toggleTodo, load: tasks.loadTodos.start },

  view: ({ read, call }, { id }: { id: string }) => {
    // Opened directly from its URL: nothing is loaded yet.
    if (read.loadStatus.peek().phase === "idle") call.load();
    const todo = () => read.todos.get().find((candidate) => candidate.id === id);

    return (
      <section class={styles.details}>
        <Link to={{ name: "list" }} class={styles.back}>
          ← All tasks
        </Link>
        {when(
          () => todo() !== undefined,
          () => (
            <div>
              <h2 class={styles.detailsTitle}>{() => todo()?.title ?? ""}</h2>
              <p>{() => (todo()?.done ? "Done." : "Not done yet.")}</p>
              <button class={styles.submit} disabled={() => todo()?.syncing ?? true} onClick={() => call.toggle(id)}>
                {() => (todo()?.done ? "Mark as not done" : "Mark as done")}
              </button>
            </div>
          ),
          () => (
            <p>
              {() => (read.loadStatus.get().phase === "running" ? "Loading…" : `There is no task with the id "${id}".`)}
            </p>
          )
        )}
      </section>
    );
  },
});
