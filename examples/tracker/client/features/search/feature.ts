import { defineFeature } from "straightedge";
import { navigation } from "../navigation/index.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { SearchBox } from "./SearchBox.tsx";
import { searchStore } from "./store.ts";

export const search = defineFeature({
  name: "search",
  dependsOn: [ui, navigation, notifications, session],
  stores: [searchStore],
  components: [SearchBox],
  exports: { SearchBox },
});
