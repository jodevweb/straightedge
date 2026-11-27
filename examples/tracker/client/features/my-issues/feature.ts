import { defineFeature } from "straightedge";
import { navigation } from "../navigation/index.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { myIssuesStore } from "./store.ts";
import { MyIssueList, MyIssueRow, MyIssuesPage } from "./MyIssues.tsx";

export const myIssues = defineFeature({
  name: "my-issues",
  dependsOn: [ui, navigation, notifications, session],
  stores: [myIssuesStore],
  components: [MyIssueList, MyIssueRow, MyIssuesPage],
  exports: {
    /** Live: issues.issueChanged → issueChanged(issue). */
    issueChanged: myIssuesStore.actions.issueChanged,
    MyIssueList,
    MyIssuesPage,
  },
});
