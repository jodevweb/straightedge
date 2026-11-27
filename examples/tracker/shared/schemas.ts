// The Tracker's data, declared once. The browser validates forms with these schemas, the server validates
// every request with the same ones: a rule changed here changes on both sides.

import { schema } from "straightedge";
import type { Infer } from "straightedge";

// --- Values ----------------------------------------------------------------------------

export const STATUSES = ["todo", "doing", "review", "done"] as const;
export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
/** Story points: the Fibonacci scale teams estimate with. */
export const POINTS = [1, 2, 3, 5, 8, 13] as const;

export type Status = (typeof STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];

export const STATUS_LABELS: Readonly<Record<Status, string>> = {
  todo: "To do",
  doing: "In progress",
  review: "In review",
  done: "Done",
};

export const PRIORITY_LABELS: Readonly<Record<Priority, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

const id = () => schema.string({ min: 1, max: 64 });
const timestamp = () => schema.string({ min: 1 }); // ISO date-time, set by the server

// --- Members -----------------------------------------------------------------------------

export const member = schema.object({
  id: id(),
  name: schema.string(),
  /** Two letters for the avatar. */
  initials: schema.string({ min: 1, max: 2 }),
  /** Hue of the avatar, 0-359. */
  hue: schema.number({ integer: true, min: 0, max: 359 }),
  role: schema.string(),
});
export type Member = Infer<typeof member>;

// --- Projects ----------------------------------------------------------------------------

export const project = schema.object({
  id: id(),
  /** Short uppercase key, prefix of issue numbers: WEB → WEB-12. */
  key: schema.string({ pattern: /^[A-Z]{2,5}$/ }),
  name: schema.string(),
  description: schema.string({ min: 0 }),
  /** Issues per status (all of them, done included), for the overview. */
  counts: schema.object({
    todo: schema.number({ integer: true, min: 0 }),
    doing: schema.number({ integer: true, min: 0 }),
    review: schema.number({ integer: true, min: 0 }),
    done: schema.number({ integer: true, min: 0 }),
  }),
});
export type Project = Infer<typeof project>;

// --- Issues ------------------------------------------------------------------------------

export const issue = schema.object({
  id: id(),
  /** Human reference, unique: "WEB-12". */
  ref: schema.string(),
  projectId: id(),
  title: schema.string(),
  description: schema.string({ min: 0 }),
  status: schema.enum(STATUSES),
  priority: schema.enum(PRIORITIES),
  points: schema.optional(schema.number({ oneOf: POINTS })),
  assigneeId: schema.optional(id()),
  due: schema.optional(schema.date()),
  createdBy: id(),
  createdAt: timestamp(),
  updatedAt: timestamp(),
  /** Incremented on every change: an update based on an older version is refused (409). */
  version: schema.number({ integer: true, min: 1 }),
  commentCount: schema.number({ integer: true, min: 0 }),
});
export type Issue = Infer<typeof issue>;

/** What a person types to create or edit an issue. Shared by the forms and the server. */
export const issueFields = {
  title: schema.string({
    trim: true,
    min: 3,
    max: 120,
    messages: { required: "Give the issue a title.", min: "A title needs at least 3 characters." },
  }),
  description: schema.string({ trim: true, min: 0, max: 4000 }),
  status: schema.enum(STATUSES),
  priority: schema.enum(PRIORITIES),
  points: schema.optional(schema.number({ oneOf: POINTS, messages: { oneOf: "Use the scale: 1, 2, 3, 5, 8 or 13." } })),
  assigneeId: schema.optional(id()),
  due: schema.optional(schema.date()),
};

/** Cross-field rule, on both sides: urgent work needs an owner. */
function urgentNeedsAssignee(value: { readonly priority: Priority; readonly assigneeId?: string }): Readonly<Record<string, string>> {
  return value.priority === "urgent" && value.assigneeId === undefined
    ? { assigneeId: "An urgent issue needs someone assigned." }
    : {};
}

export const issueDraft = schema.object(issueFields, { check: urgentNeedsAssignee });
export type IssueDraft = Infer<typeof issueDraft>;

export const createIssueInput = schema.object({ projectId: id(), ...issueFields }, { check: urgentNeedsAssignee });
export type CreateIssueInput = Infer<typeof createIssueInput>;

export const updateIssueInput = schema.object(
  { id: id(), version: schema.number({ integer: true, min: 1 }), ...issueFields },
  { check: urgentNeedsAssignee }
);
export type UpdateIssueInput = Infer<typeof updateIssueInput>;

/** The board's quick move: only the status, with the version it was based on. */
export const moveIssueInput = schema.object({
  id: id(),
  version: schema.number({ integer: true, min: 1 }),
  status: schema.enum(STATUSES),
});
export type MoveIssueInput = Infer<typeof moveIssueInput>;

// --- Comments ----------------------------------------------------------------------------

export const comment = schema.object({
  id: id(),
  issueId: id(),
  authorId: id(),
  body: schema.string(),
  createdAt: timestamp(),
});
export type Comment = Infer<typeof comment>;

const commentFields = {
  body: schema.string({ trim: true, min: 1, max: 2000, messages: { required: "Write something first." } }),
};

export const commentDraft = schema.object(commentFields);

export const addCommentInput = schema.object({ issueId: id(), ...commentFields });
export type AddCommentInput = Infer<typeof addCommentInput>;

// --- Activity ----------------------------------------------------------------------------

/** One line of the live activity feed: who did what, on which issue. */
export const activity = schema.object({
  id: id(),
  at: timestamp(),
  actorId: id(),
  issueId: id(),
  issueRef: schema.string(),
  issueTitle: schema.string(),
  kind: schema.enum(["created", "updated", "moved", "commented", "deleted"]),
  /** For moves: the new status. */
  status: schema.optional(schema.enum(STATUSES)),
});
export type Activity = Infer<typeof activity>;
