import { defineFeature } from "straightedge";
import { ui } from "../ui/index.ts";
import { notificationStore } from "./store.ts";
import { ToastItem, ToastList } from "./ToastList.tsx";

export const notifications = defineFeature({
  name: "notifications",
  dependsOn: [ui],
  stores: [notificationStore],
  components: [ToastList, ToastItem],
  exports: {
    /** Shows a message: notify({ text: "Saved.", tone: "success" }). */
    notify: notificationStore.actions.notify,
    /** A task failed: notifyFailure({ what: "move WEB-3", error }). Ignores 401 (the sign-in page answers it). */
    notifyFailure: notificationStore.actions.notifyFailure,
    ToastList,
  },
});
