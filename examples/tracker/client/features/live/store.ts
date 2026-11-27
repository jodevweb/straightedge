// Live updates: what the server pushes (another tab moved a card, commented, changed chaos mode) goes to the
// stores that show it. One action per event, so the journal shows each event once, with the stores it changed.
//
// The connection state is inferred: the api client does not expose the event stream's state, so a cheap read
// (dev.chaos) checks the server now and then; any event received also proves the connection works.

import { ApiError, connect, defineStore } from "straightedge";
import { devApi } from "../../../shared/api.ts";
import type { Activity, Comment, Issue } from "../../../shared/schemas.ts";
import { activity } from "../activity/index.ts";
import { board } from "../board/index.ts";
import { devbar } from "../devbar/index.ts";
import { issue } from "../issue/index.ts";
import { myIssues } from "../my-issues/index.ts";
import { projects } from "../projects/index.ts";
import { session } from "../session/index.ts";

const dev = connect(devApi);

export type Connection = "connecting" | "live" | "offline";

interface LiveState {
  connection: Connection;
}

const initialState: LiveState = { connection: "connecting" };

export const liveStore = defineStore({
  name: "live",
  calls: {
    boardIssueChanged: board.exports.issueChanged,
    pageIssueChanged: issue.exports.issueChanged,
    myIssueChanged: myIssues.exports.issueChanged,
    reloadProjects: projects.exports.reload,
    commentAdded: issue.exports.commentAdded,
    activityAdded: activity.exports.activityAdded,
    chaosChanged: devbar.exports.chaosChanged,
    endSessionIf401: session.exports.endSessionIf401,
  },
  state: initialState,

  actions: ({ state, call }) => {
    const markLive = (): void => {
      if (state.connection.get() !== "live") state.connection.set("live");
    };
    return {
      issueChanged(changed: Issue) {
        markLive();
        call.boardIssueChanged(changed);
        call.pageIssueChanged(changed);
        call.myIssueChanged(changed);
        call.reloadProjects(); // the overview's counts per status
      },
      commentAdded(comment: Comment) {
        markLive();
        call.commentAdded(comment);
      },
      activityAdded(entry: Activity) {
        markLive();
        call.activityAdded(entry);
      },
      chaosChanged(mode: "off" | "flaky" | "down") {
        markLive();
        call.chaosChanged(mode);
      },
    };
  },

  tasks: ({ task }) => ({
    // Is the server there? Also refreshes the chaos mode, which another tab may have changed while we were away.
    checkConnection: task({
      concurrency: "restart",
      run: ({ signal }) => dev.chaos({}, { signal }),
      onSuccess: ({ state, call }, { mode }) => {
        if (state.connection.get() !== "live") state.connection.set("live");
        call.chaosChanged(mode);
      },
      onError: ({ state, call }, error) => {
        call.endSessionIf401(error);
        if (!(error instanceof ApiError && error.status === 401)) state.connection.set("offline");
      },
    }),
  }),
});
