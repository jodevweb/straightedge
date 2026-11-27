// projects: the overview's data (projects with their counts, the activity feed).
//
//   app.implement(projectsApi, projectsHandlers({ db }));

import type { Handlers } from "straightedge/server";
import type { projectsApi } from "../../shared/api.ts";
import type { TrackerDb } from "../db.ts";
import { requireMember } from "../session.ts";
import type { TrackerContext } from "../session.ts";

export const ACTIVITY_SHOWN = 50;

export function projectsHandlers({ db }: { readonly db: TrackerDb }): Handlers<typeof projectsApi, TrackerContext> {
  return {
    list: (_input, ctx) => {
      requireMember(ctx);
      return db.projects();
    },

    activity: (_input, ctx) => {
      requireMember(ctx);
      return db.activity(ACTIVITY_SHOWN);
    },
  };
}
