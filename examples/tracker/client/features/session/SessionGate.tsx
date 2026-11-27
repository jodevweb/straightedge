import { component, match } from "straightedge";
import type { Child } from "straightedge";
import { ui } from "../ui/index.ts";
import { sessionStore } from "./store.ts";
import { styles } from "./styles.ts";
import { SignInPage } from "./SignInPage.tsx";

const { state, tasks } = sessionStore;
const { Spinner } = ui.exports;

/**
 * The app exists only for a signed-in member: before that, the sign-in page. It is not a route, because any URL
 * can need it (a shared link to an issue opens on the sign-in page, then on the issue).
 * `app` is built again at every sign-in: nothing from the previous member's views survives.
 */
export const SessionGate = component({
  name: "SessionGate",
  reads: { session: state.session },
  calls: { restore: tasks.restore.start },

  view: ({ read, call }, { app }: { app: () => Child }) => {
    if (read.session.peek().phase === "checking") call.restore();
    return match(() => read.session.get(), "phase", {
      checking: () => (
        <div class={styles.center}>
          <Spinner label="Loading Tracker…" />
        </div>
      ),
      signedOut: () => <SignInPage />,
      signedIn: () => app(),
    });
  },
});
