import { defineFeature } from "straightedge";
import { activity } from "../activity/index.ts";
import { board } from "../board/index.ts";
import { devbar } from "../devbar/index.ts";
import { issue } from "../issue/index.ts";
import { live } from "../live/index.ts";
import { myIssues } from "../my-issues/index.ts";
import { navigation } from "../navigation/index.ts";
import { notifications } from "../notifications/index.ts";
import { projects } from "../projects/index.ts";
import { search } from "../search/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { AppShell, NotFoundPage, OverviewPage, Pages } from "./Pages.tsx";

/** The app's shell: the sign-in gate, the header, which page shows for which URL, the dev bar. */
export const pages = defineFeature({
  name: "pages",
  dependsOn: [activity, board, devbar, issue, live, myIssues, navigation, notifications, projects, search, session, ui],
  components: [Pages, AppShell, OverviewPage, NotFoundPage],
  exports: { Pages },
});
