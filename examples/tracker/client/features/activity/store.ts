// The live feed of the team's changes, newest first. Loaded once, then fed by live events (see the live feature).

import { connect, defineStore } from "straightedge";
import { projectsApi } from "../../../shared/api.ts";
import type { Activity } from "../../../shared/schemas.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";

const projects = connect(projectsApi);

/** The feed shows this many lines; older ones fall off. */
const KEPT = 12;

interface ActivityState {
  entries: readonly Activity[];
}

const initialState: ActivityState = { entries: [] };

export const activityStore = defineStore({
  name: "activity",
  calls: { notifyFailure: notifications.exports.notifyFailure, endSessionIf401: session.exports.endSessionIf401 },
  state: initialState,

  actions: ({ state }) => ({
    /** Live: projects.activityAdded. Ignored if already there (the load may have brought it). */
    activityAdded(entry: Activity) {
      state.entries.update((entries) =>
        entries.some((existing) => existing.id === entry.id) ? entries : [entry, ...entries].slice(0, KEPT)
      );
    },
  }),

  tasks: ({ task }) => ({
    loadActivity: task({
      concurrency: "restart",
      run: ({ signal }) => projects.activity({}, { signal }),
      onSuccess: ({ state }, entries) => {
        state.entries.set(entries.slice(0, KEPT));
      },
      onError: ({ call }, error) => {
        call.endSessionIf401(error);
        call.notifyFailure({ what: "load the activity", error });
      },
    }),
  }),
});
