import { defineFeature } from "straightedge";
import { activity } from "../activity/index.ts";
import { board } from "../board/index.ts";
import { devbar } from "../devbar/index.ts";
import { issue } from "../issue/index.ts";
import { myIssues } from "../my-issues/index.ts";
import { projects } from "../projects/index.ts";
import { session } from "../session/index.ts";
import { LiveConnection } from "./LiveConnection.tsx";
import { liveStore } from "./store.ts";

/** The server's live events, passed to the stores that show them; and the connection indicator. */
export const live = defineFeature({
  name: "live",
  dependsOn: [activity, board, devbar, issue, myIssues, projects, session],
  stores: [liveStore],
  components: [LiveConnection],
  exports: { LiveConnection },
});
