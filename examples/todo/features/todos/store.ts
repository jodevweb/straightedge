// Tasks: the list, adding, syncing with the server.
// Dependencies (declared, and nothing else): the active filter, and sending notifications.

import { defineStore } from "straightedge";
import { filters } from "../filters/index.ts";
import { notifications } from "../notifications/index.ts";
import { api } from "./api.ts";

export interface Todo {
  readonly id: string;
  readonly title: string;
  readonly done: boolean;
  /** True until the server has confirmed the save. */
  readonly syncing: boolean;
}

interface TodoState {
  todos: readonly Todo[];
  draft: string;
}

const initialState: TodoState = { todos: [], draft: "" };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

export const todoStore = defineStore({
  name: "todos",
  reads: { filter: filters.exports.filter },
  calls: { notify: notifications.exports.notify },
  state: initialState,

  derived: (state, { read }) => ({
    remaining: () => state.todos.get().filter((todo) => !todo.done).length,
    hasDone: () => state.todos.get().some((todo) => todo.done),
    canAdd: () => state.draft.get().trim() !== "",
    visibleTodos: (): readonly Todo[] => {
      const todos = state.todos.get();
      switch (read.filter.get()) {
        case "active":
          return todos.filter((todo) => !todo.done);
        case "done":
          return todos.filter((todo) => todo.done);
        case "all":
          return todos;
      }
    },
  }),

  actions: ({ state }) => ({
    setDraft(text: string) {
      state.draft.set(text);
    },
    toggleTodo(id: string) {
      state.todos.update((todos) => todos.map((todo) => (todo.id === id ? { ...todo, done: !todo.done } : todo)));
    },
    removeTodo(id: string) {
      state.todos.update((todos) => todos.filter((todo) => todo.id !== id));
    },
    clearDone() {
      state.todos.update((todos) => todos.filter((todo) => !todo.done));
    },
  }),

  tasks: ({ task }) => ({
    // Reloading restarts from scratch: an old response must never overwrite a newer one.
    loadTodos: task({
      concurrency: "restart",
      run: ({ signal }) => api.listTodos(signal),
      onSuccess: ({ state }, todos) => {
        state.todos.set(todos.map((todo) => ({ ...todo, syncing: false })));
      },
      onError: ({ call }, error) => {
        call.notify(`Could not load tasks: ${messageOf(error)}`);
      },
    }),

    // Several additions can be in flight at the same time.
    createTodo: task({
      concurrency: "parallel",
      onStart: ({ state }, input: { readonly id: string; readonly title: string }) => {
        // Optimistic: the task shows up right away, marked as "saving".
        state.todos.update((todos) => [...todos, { ...input, done: false, syncing: true }]);
        state.draft.set("");
      },
      run: ({ signal }, input) => api.createTodo(input, signal),
      onSuccess: ({ state }, saved) => {
        state.todos.update((todos) =>
          todos.map((todo) => (todo.id === saved.id ? { ...todo, title: saved.title, syncing: false } : todo))
        );
      },
      onError: ({ state, call }, error, input) => {
        // Undo the optimistic addition, give the text back to the user, and tell them.
        state.todos.update((todos) => todos.filter((todo) => todo.id !== input.id));
        state.draft.set(input.title);
        call.notify(`"${input.title}" was not saved: ${messageOf(error)}`);
      },
    }),

    // Renaming several tasks at once is allowed; each one reverts to its previous title on failure.
    renameTodo: task({
      concurrency: "parallel",
      onStart: ({ state }, input: { readonly id: string; readonly title: string; readonly previous: string }) => {
        state.todos.update((todos) =>
          todos.map((todo) => (todo.id === input.id ? { ...todo, title: input.title, syncing: true } : todo))
        );
      },
      run: ({ signal }, input) => api.renameTodo({ id: input.id, title: input.title }, signal),
      onSuccess: ({ state }, saved) => {
        state.todos.update((todos) =>
          todos.map((todo) => (todo.id === saved.id ? { ...todo, title: saved.title, syncing: false } : todo))
        );
      },
      onError: ({ state, call }, error, input) => {
        state.todos.update((todos) =>
          todos.map((todo) => (todo.id === input.id ? { ...todo, title: input.previous, syncing: false } : todo))
        );
        call.notify(`"${input.title}" was not saved: ${messageOf(error)}`);
      },
    }),
  }),
});
