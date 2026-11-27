import { component, onMount, when } from "straightedge";
import type { ReadonlySignal } from "straightedge";
import { STATUSES, STATUS_LABELS } from "../../../shared/schemas.ts";
import type { Issue, Status } from "../../../shared/schemas.ts";
import { navigation } from "../navigation/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { boardStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, tasks } = boardStore;
const { Link } = navigation.exports;
const { Avatar, IconButton, PriorityBadge } = ui.exports;

/** Today as "2026-11-06", in the user's time zone (due dates are calendar days). */
function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** "2026-11-08" → "Nov 8". */
function shortDate(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString("en", { month: "short", day: "numeric" });
}

/** The status one column to the left (-1) or right (+1), or null at the edge of the board. */
function neighbour(status: Status, step: -1 | 1): Status | null {
  return STATUSES[STATUSES.indexOf(status) + step] ?? null;
}

export interface IssueCardProps {
  readonly issue: ReadonlySignal<Issue>;
  /** Called when the card was moved with the keyboard: the board focuses it again in its new column. */
  readonly onKeyboardMove: (id: string) => void;
  /** True if this card should take the focus when it appears (it was just moved with the keyboard). */
  readonly takesFocus: () => boolean;
}

/**
 * One issue on the board. ← / → move it to the next column (buttons, or the arrow keys while the card has the
 * focus): optimistic, so it moves at once and comes back if the server refuses.
 */
export const IssueCard = component({
  name: "IssueCard",
  reads: { moving: state.moving, members: session.exports.members },
  calls: { move: tasks.moveIssue.start },

  view: ({ read, call }, { issue, onKeyboardMove, takesFocus }: IssueCardProps) => {
    const isMoving = (): boolean => read.moving.get().includes(issue.get().id);
    const assignee = () => read.members.get().find((member) => member.id === issue.get().assigneeId);
    const overdue = (): boolean => {
      const { due, status } = issue.get();
      return due !== undefined && status !== "done" && due < today();
    };

    const moveBy = (step: -1 | 1): void => {
      const current = issue.peek();
      const to = neighbour(current.status, step);
      if (to !== null && !read.moving.peek().includes(current.id)) call.move({ issue: current, to });
    };

    const card = (
      <article
        class={() => [styles.card, isMoving() && styles.cardMoving]}
        aria-label={() => `${issue.get().ref}: ${issue.get().title}`}
        aria-busy={() => (isMoving() ? "true" : "false")}
        aria-keyshortcuts="ArrowLeft ArrowRight"
        attrs={{ tabindex: 0 }}
        onKeydown={(event) => {
          if (event.target !== event.currentTarget) return; // a key in the card's link or buttons is theirs
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          onKeyboardMove(issue.peek().id); // first: the card reappears in its new column as soon as the move starts
          moveBy(event.key === "ArrowLeft" ? -1 : 1);
        }}
      >
        <div class={styles.cardTop}>
          <span class={styles.ref}>{issue.peek().ref}</span>
          <PriorityBadge priority={() => issue.get().priority} />
        </div>
        <Link to={{ name: "issue", params: { ref: issue.peek().ref } }} class={styles.title}>
          {() => issue.get().title}
        </Link>
        <div class={styles.cardBottom}>
          {when(
            () => issue.get().due !== undefined,
            () => (
              <span class={() => [styles.meta, overdue() && styles.overdue]}>
                {() => (overdue() ? `Overdue · ${shortDate(issue.get().due ?? "")}` : `Due ${shortDate(issue.get().due ?? "")}`)}
              </span>
            )
          )}
          {when(
            () => issue.get().points !== undefined,
            () => (
              <span class={styles.points} title="Story points">
                {() => issue.get().points ?? ""}
              </span>
            )
          )}
          {when(
            () => issue.get().commentCount > 0,
            () => <span class={styles.meta}>{() => `💬 ${issue.get().commentCount}`}</span>
          )}
          <span class={styles.spacer} />
          {when(
            () => isMoving(),
            () => <span class={styles.saving}>Saving…</span>,
            () => (
              <span class={styles.moves}>
                <IconButton
                  icon="←"
                  label={() => {
                    const to = neighbour(issue.get().status, -1);
                    return to === null ? "Already in the first column" : `Move ${issue.get().ref} to ${STATUS_LABELS[to]}`;
                  }}
                  disabled={() => neighbour(issue.get().status, -1) === null}
                  onClick={() => moveBy(-1)}
                />
                <IconButton
                  icon="→"
                  label={() => {
                    const to = neighbour(issue.get().status, 1);
                    return to === null ? "Already in the last column" : `Move ${issue.get().ref} to ${STATUS_LABELS[to]}`;
                  }}
                  disabled={() => neighbour(issue.get().status, 1) === null}
                  onClick={() => moveBy(1)}
                />
              </span>
            )
          )}
          <Avatar member={assignee} size="small" />
        </div>
      </article>
    ) as HTMLElement; // JSX gives a Node; this one is an <article>, focused below
    onMount(() => {
      if (takesFocus()) card.focus();
    });
    return <li>{card}</li>;
  },
});
