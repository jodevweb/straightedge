// The boards: each project's issues, by project key. Moves are optimistic (the card moves at once, and goes back
// with a message if the server refuses); creating an issue goes through the shared schema, then the server.

import { ApiError, connect, defineStore, errorsOf } from "straightedge";
import type { Errors } from "straightedge";
import { issuesApi } from "../../../shared/api.ts";
import { STATUS_LABELS } from "../../../shared/schemas.ts";
import type { CreateIssueInput, Issue, Status } from "../../../shared/schemas.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";

const issues = connect(issuesApi);

/** "WEB-12" → "WEB": the board an issue belongs to. */
export function boardKeyOf(issue: Issue): string {
  return issue.ref.slice(0, issue.ref.indexOf("-"));
}

export interface MoveInput {
  readonly issue: Issue;
  readonly to: Status;
}

interface BoardState {
  /** Each loaded board's issues, by project key ("WEB"). */
  boards: Readonly<Record<string, readonly Issue[]>>;
  /** Issues with a move on its way to the server: their move buttons wait. */
  moving: readonly string[];
  /** The project whose "New issue" dialog is open (a store: it survives a dev reload), or null. */
  newIssueFor: string | null;
  /** What the server said about the last creation attempt, shown in the form. */
  createErrors: Errors;
}

const initialState: BoardState = { boards: {}, moving: [], newIssueFor: null, createErrors: {} };

function replaceIssue(list: readonly Issue[], issue: Issue): readonly Issue[] {
  return list.map((existing) => (existing.id === issue.id ? issue : existing));
}

export const boardStore = defineStore({
  name: "board",
  calls: {
    notify: notifications.exports.notify,
    notifyFailure: notifications.exports.notifyFailure,
    endSessionIf401: session.exports.endSessionIf401,
  },
  state: initialState,

  actions: ({ state }) => ({
    openNewIssue(projectKey: string) {
      state.newIssueFor.set(projectKey);
      state.createErrors.set({});
    },
    closeNewIssue() {
      state.newIssueFor.set(null);
    },
    /**
     * Live: an issue changed (in this tab or another). Applied to its board if that board is loaded, unless
     * the board already holds a newer version.
     */
    issueChanged(issue: Issue) {
      const key = boardKeyOf(issue);
      const board = state.boards.get()[key];
      if (board === undefined) return;
      const current = board.find((existing) => existing.id === issue.id);
      if (current !== undefined && current.version >= issue.version) return;
      const next = current === undefined ? [...board, issue] : replaceIssue(board, issue);
      state.boards.update((boards) => ({ ...boards, [key]: next }));
    },
  }),

  tasks: ({ task }) => ({
    // Restart: switching boards quickly only keeps the last answer.
    loadBoard: task({
      concurrency: "restart",
      run: ({ signal }, input: { readonly projectKey: string }) => issues.byProject(input, { signal }),
      onSuccess: ({ state }, list, { projectKey }) => {
        state.boards.update((boards) => ({ ...boards, [projectKey]: list }));
      },
      onError: ({ call }, error, { projectKey }) => {
        call.endSessionIf401(error);
        if (!(error instanceof ApiError && error.status === 404)) call.notifyFailure({ what: `load the ${projectKey} board`, error });
      },
    }),

    // Parallel: moving several cards quickly sends several requests. One card has one move at a time (its
    // buttons wait while it is in `moving`): the next move needs the version the first one returns.
    moveIssue: task({
      concurrency: "parallel",
      onStart: ({ state }, { issue, to }: MoveInput) => {
        const key = boardKeyOf(issue);
        const board = state.boards.get()[key] ?? [];
        state.boards.update((boards) => ({ ...boards, [key]: replaceIssue(board, { ...issue, status: to }) }));
        state.moving.update((moving) => [...moving, issue.id]);
      },
      run: ({ signal }, { issue, to }) => issues.move({ id: issue.id, version: issue.version, status: to }, { signal }),
      onSuccess: ({ state }, saved) => {
        const key = boardKeyOf(saved);
        const board = state.boards.get()[key] ?? [];
        // The live event may have brought this version (or a newer one) first.
        const current = board.find((existing) => existing.id === saved.id);
        if (current === undefined || current.version <= saved.version) {
          state.boards.update((boards) => ({ ...boards, [key]: replaceIssue(board, saved) }));
        }
        state.moving.update((moving) => moving.filter((id) => id !== saved.id));
      },
      onError: ({ state, call }, error, { issue, to }) => {
        // Roll back, unless a newer version arrived meanwhile (then the board already shows the truth).
        const key = boardKeyOf(issue);
        const board = state.boards.get()[key] ?? [];
        const current = board.find((existing) => existing.id === issue.id);
        if (current !== undefined && current.version === issue.version) {
          state.boards.update((boards) => ({ ...boards, [key]: replaceIssue(board, issue) }));
        }
        state.moving.update((moving) => moving.filter((id) => id !== issue.id));
        call.endSessionIf401(error);
        call.notifyFailure({ what: `move ${issue.ref} to ${STATUS_LABELS[to]}`, error });
      },
    }),

    // Ignore: a double click on "Create" creates one issue.
    createIssue: task({
      concurrency: "ignore",
      onStart: ({ state }) => {
        state.createErrors.set({});
      },
      run: ({ signal }, input: CreateIssueInput) => issues.create(input, { signal }),
      onSuccess: ({ state, call }, created) => {
        const key = boardKeyOf(created);
        const board = state.boards.get()[key] ?? [];
        if (!board.some((existing) => existing.id === created.id)) {
          state.boards.update((boards) => ({ ...boards, [key]: [...board, created] }));
        }
        state.newIssueFor.set(null);
        call.notify({ text: `${created.ref} created.`, tone: "success" });
      },
      onError: ({ state, call }, error) => {
        call.endSessionIf401(error);
        state.createErrors.set(errorsOf(error)); // the form shows them: on their field, or above the buttons
      },
    }),
  }),
});
