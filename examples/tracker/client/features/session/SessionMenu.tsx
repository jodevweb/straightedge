import { component } from "straightedge";
import { ui } from "../ui/index.ts";
import { sessionStore } from "./store.ts";
import { styles } from "./styles.ts";

const { derived, tasks } = sessionStore;
const { Avatar, Button } = ui.exports;

/** The header's corner: who is signed in, and the way out. */
export const SessionMenu = component({
  name: "SessionMenu",
  reads: { me: derived.me, signOutStatus: tasks.signOut.status },
  calls: { signOut: tasks.signOut.start },

  view: ({ read, call }) => (
    <div class={styles.menu}>
      <Avatar member={() => read.me.get() ?? undefined} />
      <span class={styles.menuName}>{() => read.me.get()?.name ?? ""}</span>
      <Button
        variant="ghost"
        size="small"
        disabled={() => read.signOutStatus.get().phase === "running"}
        onClick={() => call.signOut()}
      >
        Sign out
      </Button>
    </div>
  ),
});
