// Everything the browser can ask the server, and everything the server pushes back live.
// The server implements these (server/), the client calls them (client/): a change here stops both from
// compiling until they agree.

import { defineApi, endpoint, schema } from "straightedge";
import {
  activity,
  addCommentInput,
  comment,
  createIssueInput,
  issue,
  member,
  moveIssueInput,
  project,
  updateIssueInput,
} from "./schemas.ts";

const none = schema.object({});
const ok = schema.object({ ok: schema.boolean() });

/** Signing in and out. The only api usable without a session. */
export const authApi = defineApi({
  name: "auth",
  endpoints: {
    /** The members to pick from on the sign-in page (demo: no passwords). */
    members: endpoint({ input: none, output: schema.array(member) }),
    /** The signed-in member, or nothing. */
    me: endpoint({ input: none, output: schema.object({ member: schema.optional(member) }) }),
    signIn: endpoint({ input: schema.object({ memberId: schema.string() }), output: member }),
    signOut: endpoint({ input: none, output: ok }),
  },
});

export const projectsApi = defineApi({
  name: "projects",
  endpoints: {
    list: endpoint({ input: none, output: schema.array(project) }),
    /** The latest changes, newest first. */
    activity: endpoint({ input: none, output: schema.array(activity) }),
  },
  events: {
    activityAdded: activity,
  },
});

export const issuesApi = defineApi({
  name: "issues",
  endpoints: {
    /** One project's board. */
    byProject: endpoint({ input: schema.object({ projectKey: schema.string() }), output: schema.array(issue) }),
    /** Open issues assigned to the signed-in member, all projects. */
    mine: endpoint({ input: none, output: schema.array(issue) }),
    /** One issue and its comments, by reference ("WEB-12"). 404 if it does not exist. */
    get: endpoint({
      input: schema.object({ ref: schema.string() }),
      output: schema.object({ issue, comments: schema.array(comment) }),
    }),
    /** Title and reference search, best matches first, at most 8. */
    search: endpoint({
      input: schema.object({ query: schema.string({ trim: true, min: 1, max: 100 }) }),
      output: schema.array(issue),
    }),
    create: endpoint({ input: createIssueInput, output: issue }),
    /** 409 if `version` is not the current one: someone changed the issue meanwhile. */
    update: endpoint({ input: updateIssueInput, output: issue }),
    /** The board's quick move. Same version rule. */
    move: endpoint({ input: moveIssueInput, output: issue }),
    addComment: endpoint({ input: addCommentInput, output: comment }),
  },
  events: {
    /** An issue was created or changed: the full new version. */
    issueChanged: issue,
    commentAdded: comment,
  },
});

/** Demo controls. */
export const devApi = defineApi({
  name: "dev",
  endpoints: {
    chaos: endpoint({ input: none, output: schema.object({ mode: schema.enum(["off", "flaky", "down"]) }) }),
    /**
     * Chaos mode: "flaky" = every change waits 600 ms and 30% of them fail; "down" = every change fails.
     * Shows optimistic updates rolling back, in every open tab.
     */
    setChaos: endpoint({
      input: schema.object({ mode: schema.enum(["off", "flaky", "down"]) }),
      output: schema.object({ mode: schema.enum(["off", "flaky", "down"]) }),
    }),
  },
  events: {
    chaosChanged: schema.object({ mode: schema.enum(["off", "flaky", "down"]) }),
  },
});
