// The issue on screen (/issues/:ref): its latest version, the version its edit form started from, its comments.
//
// Two versions on purpose: live events update `issue` (the details panel shows what changed), but never the
// form, which keeps what the user typed and the `base` it started from. Saving sends base.version: if someone
// changed the issue meanwhile, the server answers 409 and the form says so, with a Reload button.

import { ApiError, connect, defineStore, errorsOf } from "straightedge";
import type { Errors } from "straightedge";
import { issuesApi } from "../../../shared/api.ts";
import type { AddCommentInput, Comment, Issue, UpdateIssueInput } from "../../../shared/schemas.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";

const issues = connect(issuesApi);

export interface SaveFailure {
  /** 409: the issue changed since the form opened. */
  readonly conflict: boolean;
  readonly errors: Errors;
}

interface IssueState {
  /** The reference in the URL ("WEB-12"). */
  ref: string | null;
  /** The latest version known (live events keep it current). */
  issue: Issue | null;
  /** The version the edit form started from. Changes on load, reload and save, never on a live event. */
  base: Issue | null;
  comments: readonly Comment[];
  saveFailure: SaveFailure | null;
  commentErrors: Errors;
  /** Comments posted from this page: each one opens a fresh, empty comment form. */
  commentsPosted: number;
}

const initialState: IssueState = {
  ref: null,
  issue: null,
  base: null,
  comments: [],
  saveFailure: null,
  commentErrors: {},
  commentsPosted: 0,
};

export const issueStore = defineStore({
  name: "issue",
  calls: {
    notify: notifications.exports.notify,
    notifyFailure: notifications.exports.notifyFailure,
    endSessionIf401: session.exports.endSessionIf401,
  },
  state: initialState,

  actions: ({ state }) => ({
    /** Live: issues.issueChanged. Only the latest version moves; the form keeps its base. */
    issueChanged(issue: Issue) {
      const current = state.issue.get();
      if (current !== null && current.id === issue.id && issue.version > current.version) state.issue.set(issue);
    },
    /** Live: issues.commentAdded (from any tab, this one included: added once). */
    commentAdded(comment: Comment) {
      if (state.issue.get()?.id !== comment.issueId) return;
      if (state.comments.get().some((existing) => existing.id === comment.id)) return;
      state.comments.update((comments) => [...comments, comment]);
    },
  }),

  tasks: ({ task }) => ({
    // Restart: going from one issue to the next only keeps the last answer.
    loadIssue: task({
      concurrency: "restart",
      onStart: ({ state }, { ref }: { readonly ref: string }) => {
        if (state.ref.get() !== ref) {
          state.ref.set(ref);
          state.issue.set(null);
          state.base.set(null);
          state.comments.set([]);
        }
        state.saveFailure.set(null);
      },
      run: ({ signal }, input) => issues.get(input, { signal }),
      onSuccess: ({ state }, { issue, comments }) => {
        state.issue.set(issue);
        state.base.set(issue);
        state.comments.set(comments);
      },
      onError: ({ call }, error, { ref }) => {
        call.endSessionIf401(error);
        if (!(error instanceof ApiError && error.status === 404)) call.notifyFailure({ what: `load ${ref}`, error });
      },
    }),

    // Ignore: a second click on Save while saving does nothing (the button is disabled anyway).
    saveIssue: task({
      concurrency: "ignore",
      onStart: ({ state }) => {
        state.saveFailure.set(null);
      },
      run: ({ signal }, input: UpdateIssueInput) => issues.update(input, { signal }),
      onSuccess: ({ state, call }, saved) => {
        state.issue.set(saved);
        state.base.set(saved);
        call.notify({ text: `${saved.ref} saved.`, tone: "success" });
      },
      onError: ({ state, call }, error) => {
        call.endSessionIf401(error);
        state.saveFailure.set({ conflict: error instanceof ApiError && error.status === 409, errors: errorsOf(error) });
      },
    }),

    addComment: task({
      concurrency: "ignore",
      onStart: ({ state }) => {
        state.commentErrors.set({});
      },
      run: ({ signal }, input: AddCommentInput) => issues.addComment(input, { signal }),
      onSuccess: ({ state }, comment) => {
        if (!state.comments.get().some((existing) => existing.id === comment.id)) {
          state.comments.update((comments) => [...comments, comment]);
        }
        state.commentsPosted.update((count) => count + 1);
      },
      onError: ({ state, call }, error) => {
        call.endSessionIf401(error);
        state.commentErrors.set(errorsOf(error));
      },
    }),
  }),
});
