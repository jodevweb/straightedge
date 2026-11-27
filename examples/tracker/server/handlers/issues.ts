// issues: boards, issue pages, search, and every change to an issue.
//
//   app.implement(issuesApi, issuesHandlers({ db, chaos, searchDelayMs: 150 }));
//
// The input was already checked against the shared schema (shared/schemas.ts) before a handler runs: title length,
// "urgent needs an assignee", the points scale... Handlers only check what needs the database (does the project
// exist? is the version current?).
// Every change follows the same steps: session → chaos → checks → write (one transaction, with its activity line)
// → publish issueChanged + activityAdded → return the new issue.

import { reject } from "straightedge/server";
import type { Handlers, HandlerContext } from "straightedge/server";
import { issuesApi, projectsApi } from "../../shared/api.ts";
import type { Activity, Issue, Member } from "../../shared/schemas.ts";
import type { Chaos } from "../chaos.ts";
import type { TrackerDb } from "../db.ts";
import { requireMember } from "../session.ts";
import type { TrackerContext } from "../session.ts";

export const SEARCH_LIMIT = 8;

export interface IssuesDeps {
  readonly db: TrackerDb;
  readonly chaos: Chaos;
  /** Artificial delay of a search, so typing fast visibly cancels older searches ("restart") in the journal. */
  readonly searchDelayMs: number;
}

export function issuesHandlers({ db, chaos, searchDelayMs }: IssuesDeps): Handlers<typeof issuesApi, TrackerContext> {
  const now = (): string => new Date().toISOString();

  const issueById = (id: string): Issue => db.issueById(id) ?? reject(404, `No issue with the id ${id}.`);

  function checkAssignee(assigneeId: string | undefined): void {
    if (assigneeId !== undefined && db.member(assigneeId) === undefined) {
      reject(400, `No member with the id ${assigneeId}.`, { assigneeId: "Unknown member." });
    }
  }

  /** 409 when the change was based on an older version, naming who changed it. */
  function checkVersion(current: Issue, version: number, me: Member): void {
    if (version === current.version) return;
    const updaterId = db.lastUpdaterOf(current.id);
    const message =
      updaterId === me.id
        ? "You changed this issue in another tab meanwhile. Reload it to see the changes."
        : `${db.member(updaterId ?? "")?.name ?? "Someone"} changed this issue meanwhile. Reload it to see the changes.`;
    reject(409, message, { "": message });
  }

  /** Writes the change and its activity line together, then tells every tab. */
  function commit(
    ctx: HandlerContext<TrackerContext>,
    me: Member,
    kind: Activity["kind"],
    write: (at: string) => Issue,
  ): Issue {
    const at = now();
    const { issue, entry } = db.transaction(() => {
      const issue = write(at);
      const entry = db.insertActivity({
        at,
        actorId: me.id,
        issueId: issue.id,
        issueRef: issue.ref,
        issueTitle: issue.title,
        kind,
        ...(kind === "moved" ? { status: issue.status } : {}),
      });
      return { issue, entry };
    });
    ctx.publish(issuesApi, "issueChanged", issue);
    ctx.publish(projectsApi, "activityAdded", entry);
    return issue;
  }

  return {
    byProject: (input, ctx) => {
      requireMember(ctx);
      const project = db.projectByKey(input.projectKey) ?? reject(404, `No project with the key ${input.projectKey}.`);
      return db.issuesOfProject(project.id);
    },

    mine: (_input, ctx) => db.openIssuesAssignedTo(requireMember(ctx).id),

    get: (input, ctx) => {
      requireMember(ctx);
      const issue = db.issueByRef(input.ref) ?? reject(404, `No issue ${input.ref}.`);
      return { issue, comments: db.commentsOf(issue.id) };
    },

    search: async (input, ctx) => {
      requireMember(ctx);
      await new Promise((resolve) => setTimeout(resolve, searchDelayMs));
      return db.searchIssues(input.query, SEARCH_LIMIT);
    },

    create: async (input, ctx) => {
      const me = requireMember(ctx);
      await chaos.beforeChange();
      if (db.projectById(input.projectId) === undefined) {
        reject(400, `No project with the id ${input.projectId}.`, { projectId: "Unknown project." });
      }
      checkAssignee(input.assigneeId);
      return commit(ctx, me, "created", (at) => db.insertIssue(input, me.id, at));
    },

    update: async (input, ctx) => {
      const me = requireMember(ctx);
      await chaos.beforeChange();
      const current = issueById(input.id);
      checkVersion(current, input.version, me);
      checkAssignee(input.assigneeId);
      const { id: _id, version: _version, ...fields } = input;
      return commit(ctx, me, "updated", (at) => db.updateIssue(current.id, fields, me.id, at));
    },

    move: async (input, ctx) => {
      const me = requireMember(ctx);
      await chaos.beforeChange();
      const current = issueById(input.id);
      checkVersion(current, input.version, me);
      return commit(ctx, me, "moved", (at) => db.moveIssue(current.id, input.status, me.id, at));
    },

    addComment: async (input, ctx) => {
      const me = requireMember(ctx);
      await chaos.beforeChange();
      const issue = issueById(input.issueId);
      const at = now();
      const { comment, entry } = db.transaction(() => ({
        comment: db.insertComment(issue.id, me.id, input.body, at),
        entry: db.insertActivity({ at, actorId: me.id, issueId: issue.id, issueRef: issue.ref, issueTitle: issue.title, kind: "commented" }),
      }));
      ctx.publish(issuesApi, "commentAdded", comment);
      // The comment count is part of the issue: boards show it.
      ctx.publish(issuesApi, "issueChanged", issueById(issue.id));
      ctx.publish(projectsApi, "activityAdded", entry);
      return comment;
    },
  };
}
