// The header's search: by title or reference ("WEB-12"), best matches first.

import { connect, defineStore } from "straightedge";
import { issuesApi } from "../../../shared/api.ts";
import type { Issue } from "../../../shared/schemas.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";

const issues = connect(issuesApi);

interface SearchState {
  query: string;
  results: readonly Issue[];
}

const initialState: SearchState = { query: "", results: [] };

export const searchStore = defineStore({
  name: "search",
  calls: { notifyFailure: notifications.exports.notifyFailure, endSessionIf401: session.exports.endSessionIf401 },
  state: initialState,

  actions: ({ state }) => ({
    /** Empty box: no query, no results (cancel the search task too: its late answer would bring them back). */
    clearSearch() {
      state.query.set("");
      state.results.set([]);
    },
  }),

  tasks: ({ task }) => ({
    // Restart: every keystroke cancels the search still on its way (watch the journal: "discarded").
    search: task({
      concurrency: "restart",
      onStart: ({ state }, { query }: { readonly query: string }) => {
        state.query.set(query);
      },
      run: ({ signal }, { query }) => issues.search({ query }, { signal }),
      onSuccess: ({ state }, results) => {
        state.results.set(results);
      },
      onError: ({ call }, error) => {
        call.endSessionIf401(error);
        call.notifyFailure({ what: "search", error });
      },
    }),
  }),
});
