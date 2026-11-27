// Who is using the app. Signing in is picking a member (a demo: no passwords, the page says so); the server
// keeps the session in a signed cookie. Any store that gets a 401 calls endSessionIf401: the sign-in page shows.

import { ApiError, connect, defineStore, errorsOf } from "straightedge";
import { authApi } from "../../../shared/api.ts";
import type { Member } from "../../../shared/schemas.ts";
import { notifications } from "../notifications/index.ts";

const auth = connect(authApi);

export type Session =
  | { readonly phase: "checking" }
  | { readonly phase: "signedOut" }
  | { readonly phase: "signedIn"; readonly member: Member };

interface SessionState {
  session: Session;
  /** Everyone on the team: avatars and names all over the app come from here. */
  members: readonly Member[];
  /** Why signing in (or reaching the server) failed, shown on the sign-in page. */
  problem: string | null;
}

const initialState: SessionState = { session: { phase: "checking" }, members: [], problem: null };

const reasonOf = (error: unknown): string => errorsOf(error)[""] ?? "Something went wrong.";

export const sessionStore = defineStore({
  name: "session",
  calls: { notifyFailure: notifications.exports.notifyFailure },
  state: initialState,

  derived: (state) => ({
    me: (): Member | null => {
      const session = state.session.get();
      return session.phase === "signedIn" ? session.member : null;
    },
  }),

  actions: ({ state }) => ({
    /** Called by every store's onError: a 401 means the session is gone (expired, or signed out in another tab). */
    endSessionIf401(error: unknown) {
      if (error instanceof ApiError && error.status === 401 && state.session.get().phase !== "signedOut") {
        state.session.set({ phase: "signedOut" });
        state.problem.set("Your session ended. Sign in again.");
      }
    },
  }),

  tasks: ({ task }) => ({
    /** On start: is there a session already (the cookie), and who is on the team? */
    restore: task({
      concurrency: "restart",
      onStart: ({ state }) => {
        state.problem.set(null);
      },
      run: async ({ signal }) => {
        const [me, members] = await Promise.all([auth.me({}, { signal }), auth.members({}, { signal })]);
        return { member: me.member, members };
      },
      onSuccess: ({ state }, { member, members }) => {
        state.members.set(members);
        state.session.set(member === undefined ? { phase: "signedOut" } : { phase: "signedIn", member });
      },
      onError: ({ state }, error) => {
        state.session.set({ phase: "signedOut" });
        state.problem.set(reasonOf(error));
      },
    }),

    // A second click while signing in is ignored.
    signIn: task({
      concurrency: "ignore",
      onStart: ({ state }) => {
        state.problem.set(null);
      },
      run: ({ signal }, input: { readonly memberId: string }) => auth.signIn(input, { signal }),
      onSuccess: ({ state }, member) => {
        state.session.set({ phase: "signedIn", member });
      },
      onError: ({ state }, error) => {
        state.problem.set(reasonOf(error));
      },
    }),

    signOut: task({
      concurrency: "ignore",
      run: ({ signal }) => auth.signOut({}, { signal }),
      onSuccess: ({ state }) => {
        state.session.set({ phase: "signedOut" });
      },
      onError: ({ call }, error) => {
        call.notifyFailure({ what: "sign out", error });
      },
    }),
  }),
});
