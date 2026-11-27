import { defineFeature } from "straightedge";
import { notifications } from "../notifications/index.ts";
import { ui } from "../ui/index.ts";
import { sessionStore } from "./store.ts";
import { SessionGate } from "./SessionGate.tsx";
import { SessionMenu } from "./SessionMenu.tsx";
import { SignInPage } from "./SignInPage.tsx";

/** Who is using the app: sign in, sign out, the team, and the way back to sign-in on a 401. */
export const session = defineFeature({
  name: "session",
  dependsOn: [ui, notifications],
  stores: [sessionStore],
  components: [SessionGate, SignInPage, SessionMenu],
  exports: {
    /** The signed-in member, or null. */
    me: sessionStore.derived.me,
    /** The whole team, for names and avatars. */
    members: sessionStore.state.members,
    /** Every store's onError calls it: on a 401, back to the sign-in page. */
    endSessionIf401: sessionStore.actions.endSessionIf401,
    SessionGate,
    SessionMenu,
  },
});
