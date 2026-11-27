import { component, when } from "straightedge";
import { ui } from "../../ui/index.ts";
import { todoStore } from "../store.ts";
import { styles } from "../styles.ts";

const { derived, actions, tasks } = todoStore;
const { LinkButton } = ui.exports;

export const TodoFooter = component({
  name: "TodoFooter",
  reads: { remaining: derived.remaining, hasDone: derived.hasDone, loadStatus: tasks.loadTodos.status },
  calls: { reload: tasks.loadTodos.start, clearDone: actions.clearDone },

  view: ({ read, call }) => (
    <footer class={styles.footer}>
      <span>{() => (read.remaining.get() === 1 ? "1 task left" : `${read.remaining.get()} tasks left`)}</span>
      <span class={styles.actions}>
        <LinkButton
          label="Reload"
          disabled={() => read.loadStatus.get().phase === "running"}
          onClick={() => call.reload()}
        />
        {when(
          () => read.hasDone.get(),
          () => <LinkButton label="Clear completed" onClick={() => call.clearDone()} />
        )}
      </span>
    </footer>
  ),
});
