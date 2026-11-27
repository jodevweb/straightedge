import { defineFeature } from "straightedge";
import { navigation } from "../navigation/index.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { CommentForm, CommentItem, Comments } from "./Comments.tsx";
import { IssueEditor } from "./IssueEditor.tsx";
import { IssueDetails, IssuePage } from "./IssuePage.tsx";
import { issueStore } from "./store.ts";

/** One issue's page: the edit form (with version conflicts), its details, its comments. */
export const issue = defineFeature({
  name: "issue",
  dependsOn: [ui, navigation, notifications, session],
  stores: [issueStore],
  components: [IssuePage, IssueEditor, IssueDetails, Comments, CommentItem, CommentForm],
  exports: {
    /** Live: issues.issueChanged → issueChanged(issue). */
    issueChanged: issueStore.actions.issueChanged,
    /** Live: issues.commentAdded → commentAdded(comment). */
    commentAdded: issueStore.actions.commentAdded,
    IssuePage,
  },
});
