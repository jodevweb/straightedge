import { defineFeature } from "straightedge";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { devStore } from "./store.ts";
import { ChaosSwitch, DevBar, JournalCounter } from "./DevBar.tsx";

/** The demo's footer: chaos mode, the journal panel, and a widget that crashes on demand. */
export const devbar = defineFeature({
  name: "devbar",
  dependsOn: [ui, notifications, session],
  stores: [devStore],
  components: [DevBar, ChaosSwitch, JournalCounter],
  exports: {
    /** Live: dev.chaosChanged → chaosChanged(mode). */
    chaosChanged: devStore.actions.chaosChanged,
    DevBar,
  },
});
