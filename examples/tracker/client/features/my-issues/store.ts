// The open issues assigned to the signed-in member, across projects (overview list and the "/me" page).

import { connect, defineStore } from "straightedge";
import { issuesApi } from "../../../shared/api.ts";
import type { Issue } from "../../../shared/schemas.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";

const issues = connect(issuesApi);

interface MyIssuesState {
  issues: readonly Issue[];
}

const initialState: MyIssuesState = { issues: [] };

export const myIssuesStore = defineStore({
  name: "myIssues",
  reads: { me: session.exports.me },
  calls: { notifyFailure: notifications.exports.notifyFailure, endSessionIf401: session.exports.endSessionIf401 },
  state: initialState,

  actions: ({ state, read }) => ({
    /** Live: an issue changed anywhere. It joins, stays in, or leaves the list by the same rule as the server's. */
    issueChanged(issue: Issue) {
      const mine = issue.assigneeId !== undefined && issue.assigneeId === read.me.get()?.id && issue.status !== "done";
      const list = state.issues.get();
      const present = list.some((existing) => existing.id === issue.id);
      if (mine && present) state.issues.set(list.map((existing) => (existing.id === issue.id ? issue : existing)));
      else if (mine) state.issues.set([...list, issue]);
      else if (present) state.issues.set(list.filter((existing) => existing.id !== issue.id));
    },
  }),

  tasks: ({ task }) => ({
    loadMine: task({
      concurrency: "restart",
      run: ({ signal }) => issues.mine({}, { signal }),
      onSuccess: ({ state }, list) => {
        state.issues.set(list);
      },
      onError: ({ call }, error) => {
        call.endSessionIf401(error);
        call.notifyFailure({ what: "load your issues", error });
      },
    }),
  }),
});
