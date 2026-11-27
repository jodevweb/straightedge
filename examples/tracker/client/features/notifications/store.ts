// Toasts: short messages in a corner, gone after a few seconds. This feature knows no other feature.

import { ApiError, defineStore, errorsOf } from "straightedge";

export type ToastTone = "info" | "success" | "error";

export interface Toast {
  readonly id: number;
  readonly text: string;
  readonly tone: ToastTone;
}

interface NotificationState {
  toasts: readonly Toast[];
  nextId: number;
}

const initialState: NotificationState = { toasts: [], nextId: 1 };

/** At most this many at once: the oldest goes first. */
const MAX_TOASTS = 4;

/** "Could not move WEB-3: Simulated failure (chaos mode)." — the server's own words when it gave some. */
function failureText(what: string, error: unknown): string {
  const errors = errorsOf(error);
  const reason = errors[""] ?? Object.values(errors)[0] ?? "Something went wrong.";
  return `Could not ${what}: ${reason}`;
}

export const notificationStore = defineStore({
  name: "notifications",
  state: initialState,
  actions: ({ state }) => ({
    notify(toast: { readonly text: string; readonly tone: ToastTone }) {
      const id = state.nextId.get();
      state.toasts.update((toasts) => [...toasts, { id, ...toast }].slice(-MAX_TOASTS));
      state.nextId.set(id + 1);
    },
    /**
     * A task failed: tell the user what did not happen, and why. A 401 is not shown: the session feature
     * answers it by showing the sign-in page.
     */
    notifyFailure(failure: { readonly what: string; readonly error: unknown }) {
      if (failure.error instanceof ApiError && failure.error.status === 401) return;
      const id = state.nextId.get();
      const toast: Toast = { id, text: failureText(failure.what, failure.error), tone: "error" };
      state.toasts.update((toasts) => [...toasts, toast].slice(-MAX_TOASTS));
      state.nextId.set(id + 1);
    },
    dismiss(id: number) {
      state.toasts.update((toasts) => toasts.filter((toast) => toast.id !== id));
    },
  }),
});
