import { defineFeature } from "straightedge";
import { navigation } from "../navigation/index.ts";
import { notifications } from "../notifications/index.ts";
import { projects } from "../projects/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { BoardPage } from "./BoardPage.tsx";
import { FilterBar } from "./FilterBar.tsx";
import { filterStore } from "./filters.ts";
import { IssueCard } from "./IssueCard.tsx";
import { NewIssueDialog } from "./NewIssueDialog.tsx";
import { boardStore } from "./store.ts";

/** A project's board: columns, optimistic moves, filters, and the "New issue" dialog. */
export const board = defineFeature({
  name: "board",
  dependsOn: [ui, navigation, notifications, session, projects],
  stores: [boardStore, filterStore],
  components: [BoardPage, IssueCard, FilterBar, NewIssueDialog],
  exports: {
    /** Live: issues.issueChanged → issueChanged(issue). */
    issueChanged: boardStore.actions.issueChanged,
    BoardPage,
  },
});
