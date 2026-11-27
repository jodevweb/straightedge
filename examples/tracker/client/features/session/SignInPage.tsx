import { component, each, when } from "straightedge";
import { ui } from "../ui/index.ts";
import { sessionStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, tasks } = sessionStore;
const { Avatar, Button, Spinner } = ui.exports;

/** Shown instead of any page while nobody is signed in. Demo app: pick a member, no password. */
export const SignInPage = component({
  name: "SignInPage",
  reads: { members: state.members, problem: state.problem, signInStatus: tasks.signIn.status },
  calls: { signIn: tasks.signIn.start, retry: tasks.restore.start },

  view: ({ read, call }) => (
    <main class={styles.page}>
      <div class={styles.panel}>
        <div class={styles.brand}>
          <span class={styles.mark} aria-hidden="true">
            ◆
          </span>
          Tracker
        </div>
        <div class={styles.intro}>
          <h1>Sign in</h1>
          <p class={styles.muted}>This is a demo: there are no passwords. Pick who you want to be.</p>
        </div>
        {when(
          () => read.problem.get() !== null,
          () => (
            <p class={styles.problem} role="alert">
              {() => read.problem.get() ?? ""}
            </p>
          )
        )}
        {when(
          () => read.members.get().length > 0,
          () => (
            <ul class={styles.members} aria-label="Team members">
              {each(() => read.members.get(), {
                key: (member) => member.id,
                render: (member) => (
                  <li>
                    <button
                      type="button"
                      class={styles.member}
                      disabled={() => read.signInStatus.get().phase === "running"}
                      onClick={() => call.signIn({ memberId: member.peek().id })}
                    >
                      <Avatar member={() => member.get()} size="large" />
                      <span class={styles.memberText}>
                        <span class={styles.memberName}>{() => member.get().name}</span>
                        <span class={styles.memberRole}>{() => member.get().role}</span>
                      </span>
                      <span class={styles.arrow} aria-hidden="true">
                        →
                      </span>
                    </button>
                  </li>
                ),
              })}
            </ul>
          ),
          // No members: the server could not be reached (the problem above says why).
          () => (
            <Button variant="primary" onClick={() => call.retry()}>
              Try again
            </Button>
          )
        )}
        {when(
          () => read.signInStatus.get().phase === "running",
          () => <Spinner label="Signing in…" />
        )}
        <p class={styles.note}>Tip: open a second window as someone else, and watch changes arrive live.</p>
      </div>
    </main>
  ),
});
