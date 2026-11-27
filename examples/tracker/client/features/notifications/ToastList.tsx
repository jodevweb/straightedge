import { component, each, onCleanup } from "straightedge";
import type { ReadonlySignal } from "straightedge";
import { ui } from "../ui/index.ts";
import { notificationStore } from "./store.ts";
import type { Toast, ToastTone } from "./store.ts";
import { styles } from "./styles.ts";

const { state, actions } = notificationStore;
const { IconButton } = ui.exports;

/** How long a toast stays. Errors stay longer: they are the ones worth reading. */
const DURATION_MS: Readonly<Record<ToastTone, number>> = { info: 4000, success: 4000, error: 7000 };

/** One toast. It dismisses itself after a while; the timer dies with it if it is closed first. */
export const ToastItem = component({
  name: "ToastItem",
  calls: { dismiss: actions.dismiss },
  view: ({ call }, { toast }: { toast: ReadonlySignal<Toast> }) => {
    const { id, tone } = toast.peek();
    const timer = setTimeout(() => call.dismiss(id), DURATION_MS[tone]);
    onCleanup(() => clearTimeout(timer));
    return (
      <div class={[styles.toast, styles[tone]]} role={tone === "error" ? "alert" : "status"}>
        <p class={styles.text}>{() => toast.get().text}</p>
        <IconButton label="Dismiss" icon="✕" onClick={() => call.dismiss(id)} />
      </div>
    );
  },
});

export const ToastList = component({
  name: "ToastList",
  reads: { toasts: state.toasts },
  view: ({ read }) => (
    <div class={styles.region} aria-live="polite">
      {each(() => read.toasts.get(), { key: (toast) => toast.id, render: (toast) => <ToastItem toast={toast} /> })}
    </div>
  ),
});
