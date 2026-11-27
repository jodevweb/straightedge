import { component } from "straightedge";
import { todoStore } from "../store.ts";
import { styles } from "../styles.ts";

const { state, derived, actions, tasks } = todoStore;

export const NewTodoForm = component({
  name: "NewTodoForm",
  reads: { draft: state.draft, canAdd: derived.canAdd },
  calls: { setDraft: actions.setDraft, create: tasks.createTodo.start },

  view: ({ read, call }) => {
    const submit = (event: SubmitEvent): void => {
      event.preventDefault();
      if (!read.canAdd.peek()) return;
      // The id is created on the client: the task can show up before the server responds.
      call.create({ id: crypto.randomUUID(), title: read.draft.peek().trim() });
    };

    return (
      <form class={styles.form} onSubmit={submit}>
        <input
          class={styles.input}
          placeholder="New task…"
          value={() => read.draft.get()}
          onInput={(event) => call.setDraft(event.currentTarget.value)}
        />
        <button class={styles.submit} type="submit" disabled={() => !read.canAdd.get()}>
          Add
        </button>
      </form>
    );
  },
});
