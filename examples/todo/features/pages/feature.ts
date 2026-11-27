import { defineFeature } from "straightedge";
import { navigation } from "../navigation/index.ts";
import { ui } from "../ui/index.ts";
import { notifications } from "../notifications/index.ts";
import { filters } from "../filters/index.ts";
import { todos } from "../todos/index.ts";
import { Pages } from "./Pages.tsx";

/** The app's shell: which page shows for which URL. */
export const pages = defineFeature({
  name: "pages",
  dependsOn: [navigation, ui, notifications, filters, todos],
  components: [Pages],
  exports: { Pages },
});
