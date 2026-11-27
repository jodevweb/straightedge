import { component, defineForm, each, when } from "straightedge";
import type { ReadonlySignal } from "straightedge";
import { commentDraft } from "../../../shared/schemas.ts";
import type { Comment } from "../../../shared/schemas.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { issueStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, tasks } = issueStore;
const { Avatar, Button, EmptyState, TextAreaField } = ui.exports;

const commentForm = defineForm({ name: "commentForm", schema: commentDraft, initial: { body: "" } });

/** "Nov 6, 14:05". */
export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

export const CommentItem = component({
  name: "CommentItem",
  reads: { members: session.exports.members },
  view: ({ read }, { comment }: { comment: ReadonlySignal<Comment> }) => {
    const author = () => read.members.get().find((member) => member.id === comment.get().authorId);
    return (
      <li class={styles.comment}>
        <Avatar member={author} />
        <div class={styles.commentBody}>
          <div class={styles.commentHead}>
            <span class={styles.author}>{() => author()?.name ?? "Someone"}</span>
            <time class={styles.time} attrs={{ datetime: comment.peek().createdAt }}>
              {dateTime(comment.peek().createdAt)}
            </time>
          </div>
          <p class={styles.text}>{() => comment.get().body}</p>
        </div>
      </li>
    );
  },
});

/** A new comment. The page opens a fresh one after every comment posted. */
export const CommentForm = component({
  name: "CommentForm",
  reads: { commentErrors: state.commentErrors, addStatus: tasks.addComment.status },
  calls: { add: tasks.addComment.start },

  view: ({ read, call }, { issueId }: { issueId: string }) => {
    const form = commentForm.open({ serverErrors: () => read.commentErrors.get() });
    const posting = (): boolean => read.addStatus.get().phase === "running";
    return (
      <form class={styles.commentForm} novalidate onSubmit={form.submit((values) => call.add({ issueId, ...values }))}>
        <TextAreaField label="Add a comment" field={form.fields.body} placeholder="Write a comment…" />
        <div class={styles.commentActions}>
          <span class={styles.commentError} role="alert">
            {() => form.formError() ?? ""}
          </span>
          <Button variant="primary" type="submit" disabled={posting}>
            {() => (posting() ? "Posting…" : "Comment")}
          </Button>
        </div>
      </form>
    );
  },
});

/** The discussion, oldest first. New comments from any tab appear live. */
export const Comments = component({
  name: "Comments",
  reads: { comments: state.comments, commentsPosted: state.commentsPosted },
  view: ({ read }, { issueId }: { issueId: string }) => (
    <div>
      {when(
        () => read.comments.get().length > 0,
        () => (
          <ol class={styles.comments} aria-label="Comments">
            {each(() => read.comments.get(), { key: (comment) => comment.id, render: (comment) => <CommentItem comment={comment} /> })}
          </ol>
        ),
        () => <EmptyState title="No comments yet." />
      )}
      {/* One item keyed by the number of comments posted: a new key builds a new, empty form. */}
      {each(() => [read.commentsPosted.get()], { key: (count) => count, render: () => <CommentForm issueId={issueId} /> })}
    </div>
  ),
});
