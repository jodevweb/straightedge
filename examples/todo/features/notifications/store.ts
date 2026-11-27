// Messages shown to the user. This feature knows no other feature.

import { defineStore } from "straightedge";

export interface Notification {
  readonly id: number;
  readonly text: string;
}

interface NotificationState {
  messages: readonly Notification[];
  nextId: number;
}

const initialState: NotificationState = { messages: [], nextId: 1 };

export const notificationStore = defineStore({
  name: "notifications",
  state: initialState,
  actions: ({ state }) => ({
    notify(text: string) {
      const id = state.nextId.get();
      state.messages.update((messages) => [...messages, { id, text }]);
      state.nextId.set(id + 1);
    },
    dismiss(id: number) {
      state.messages.update((messages) => messages.filter((message) => message.id !== id));
    },
  }),
});
