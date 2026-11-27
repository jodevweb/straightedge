// The projects, with their issue counts per status (the overview cards, the header's links).

import { connect, defineStore } from "straightedge";
import { projectsApi } from "../../../shared/api.ts";
import type { Project } from "../../../shared/schemas.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";

const projects = connect(projectsApi);

interface ProjectsState {
  projects: readonly Project[];
}

const initialState: ProjectsState = { projects: [] };

export const projectStore = defineStore({
  name: "projects",
  calls: { notifyFailure: notifications.exports.notifyFailure, endSessionIf401: session.exports.endSessionIf401 },
  state: initialState,

  tasks: ({ task }) => ({
    // Restart: counts change with every move; only the newest answer matters.
    loadProjects: task({
      concurrency: "restart",
      run: ({ signal }) => projects.list({}, { signal }),
      onSuccess: ({ state }, list) => {
        state.projects.set(list);
      },
      onError: ({ call }, error) => {
        call.endSessionIf401(error);
        call.notifyFailure({ what: "load the projects", error });
      },
    }),
  }),
});
