import { defineFeature } from "straightedge";
import { ui } from "../ui/index.ts";
import { notificationStore } from "./store.ts";
import { NotificationList } from "./NotificationList.tsx";

export const notifications = defineFeature({
  name: "notifications",
  dependsOn: [ui],
  stores: [notificationStore],
  components: [NotificationList],
  exports: {
    /** Show a message to the user. */
    notify: notificationStore.actions.notify,
    NotificationList,
  },
});
