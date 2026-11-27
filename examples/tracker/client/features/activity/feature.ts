import { defineFeature } from "straightedge";
import { navigation } from "../navigation/index.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { activityStore } from "./store.ts";
import { ActivityFeed, ActivityItem } from "./ActivityFeed.tsx";

export const activity = defineFeature({
  name: "activity",
  dependsOn: [ui, navigation, notifications, session],
  stores: [activityStore],
  components: [ActivityFeed, ActivityItem],
  exports: {
    /** Live: projects.activityAdded → activityAdded(entry). */
    activityAdded: activityStore.actions.activityAdded,
    ActivityFeed,
  },
});
