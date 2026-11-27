// The Tracker's storage: node:sqlite, plain SQL, prepared statements, no ORM.
//
//   const db = openDatabase(":memory:");        // or a file path; { reset: true } drops everything first
//   db.isEmpty()                                // true on first start: seed it (seed.ts)
//   db.issueByRef("WEB-3")                      // → Issue | undefined
//   db.transaction(() => { ... });              // all or nothing
//
// Every read returns objects shaped exactly like shared/schemas.ts: an absent optional field is omitted, never
// null, so what the handlers return passes the output schemas as is.

import type { DatabaseSync, SQLInputValue, StatementSync } from "node:sqlite";
import { PRIORITIES, STATUSES } from "../shared/schemas.ts";
import type { Activity, Comment, CreateIssueInput, Issue, IssueDraft, Member, Priority, Project, Status } from "../shared/schemas.ts";

// --- Loading node:sqlite without its warning ---------------------------------------------

// node:sqlite prints "ExperimentalWarning: SQLite is an experimental feature" when it is loaded. Only that one
// warning is dropped (every other warning still prints), and the module is loaded with getBuiltinModule() after
// the filter is in place: a static import would load it before any code of this file runs.
const SQLITE_WARNING = "SQLite is an experimental feature";
const emitWarning = process.emitWarning;
process.emitWarning = function (warning: string | Error, ...rest: unknown[]): void {
  const message = typeof warning === "string" ? warning : warning.message;
  if (message.startsWith(SQLITE_WARNING)) return;
  (emitWarning as (...args: unknown[]) => void).call(process, warning, ...rest);
} as typeof process.emitWarning;
const { DatabaseSync: Database } = process.getBuiltinModule("node:sqlite");

// --- Schema -------------------------------------------------------------------------------

const list = (values: readonly string[]): string => values.map((value) => `'${value}'`).join(", ");

const TABLES = `
  CREATE TABLE IF NOT EXISTS members (
    id       TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    initials TEXT NOT NULL,
    hue      INTEGER NOT NULL,
    role     TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,
    key         TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    description TEXT NOT NULL,
    next_number INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS issues (
    id            TEXT PRIMARY KEY,
    project_id    TEXT NOT NULL REFERENCES projects(id),
    number        INTEGER NOT NULL,
    ref           TEXT NOT NULL UNIQUE,
    title         TEXT NOT NULL,
    description   TEXT NOT NULL,
    status        TEXT NOT NULL CHECK (status IN (${list(STATUSES)})),
    priority      TEXT NOT NULL CHECK (priority IN (${list(PRIORITIES)})),
    points        INTEGER,
    assignee_id   TEXT REFERENCES members(id),
    due           TEXT,
    created_by    TEXT NOT NULL REFERENCES members(id),
    created_at    TEXT NOT NULL,
    updated_by    TEXT NOT NULL REFERENCES members(id),
    updated_at    TEXT NOT NULL,
    version       INTEGER NOT NULL DEFAULT 1,
    comment_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS comments (
    id         TEXT PRIMARY KEY,
    issue_id   TEXT NOT NULL REFERENCES issues(id),
    author_id  TEXT NOT NULL REFERENCES members(id),
    body       TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS activity (
    id          TEXT PRIMARY KEY,
    at          TEXT NOT NULL,
    actor_id    TEXT NOT NULL,
    issue_id    TEXT NOT NULL,
    issue_ref   TEXT NOT NULL,
    issue_title TEXT NOT NULL,
    kind        TEXT NOT NULL,
    status      TEXT
  );
`;

const DROP = `
  DROP TABLE IF EXISTS activity;
  DROP TABLE IF EXISTS comments;
  DROP TABLE IF EXISTS issues;
  DROP TABLE IF EXISTS projects;
  DROP TABLE IF EXISTS members;
`;

/** How many activity lines are kept: the feed shows the latest 50. */
export const ACTIVITY_KEPT = 50;

// --- Rows (what SQLite returns) -----------------------------------------------------------

interface IssueRow {
  readonly id: string;
  readonly project_id: string;
  readonly ref: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly priority: string;
  readonly points: number | null;
  readonly assignee_id: string | null;
  readonly due: string | null;
  readonly created_by: string;
  readonly created_at: string;
  readonly updated_by: string;
  readonly updated_at: string;
  readonly version: number;
  readonly comment_count: number;
}

interface ProjectRow {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly next_number: number;
}

interface CommentRow {
  readonly id: string;
  readonly issue_id: string;
  readonly author_id: string;
  readonly body: string;
  readonly created_at: string;
}

interface ActivityRow {
  readonly id: string;
  readonly at: string;
  readonly actor_id: string;
  readonly issue_id: string;
  readonly issue_ref: string;
  readonly issue_title: string;
  readonly kind: Activity["kind"];
  readonly status: string | null;
}

function toIssue(row: IssueRow): Issue {
  return {
    id: row.id,
    ref: row.ref,
    projectId: row.project_id,
    title: row.title,
    description: row.description,
    // The CHECK constraints above guarantee these two.
    status: row.status as Status,
    priority: row.priority as Priority,
    ...(row.points === null ? {} : { points: row.points }),
    ...(row.assignee_id === null ? {} : { assigneeId: row.assignee_id }),
    ...(row.due === null ? {} : { due: row.due }),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    commentCount: row.comment_count,
  };
}

function toComment(row: CommentRow): Comment {
  return { id: row.id, issueId: row.issue_id, authorId: row.author_id, body: row.body, createdAt: row.created_at };
}

function toActivity(row: ActivityRow): Activity {
  return {
    id: row.id,
    at: row.at,
    actorId: row.actor_id,
    issueId: row.issue_id,
    issueRef: row.issue_ref,
    issueTitle: row.issue_title,
    kind: row.kind,
    ...(row.status === null ? {} : { status: row.status as Status }),
  };
}

// Typed wrappers: node:sqlite returns loosely typed records; the row interfaces above match the tables.
function one<T>(statement: StatementSync, ...params: SQLInputValue[]): T | undefined {
  return statement.get(...params) as T | undefined;
}
function all<T>(statement: StatementSync, ...params: SQLInputValue[]): T[] {
  return statement.all(...params) as unknown as T[];
}

// --- The data layer -----------------------------------------------------------------------

/** A new activity line, before it gets its id. */
export type ActivityInput = Omit<Activity, "id">;

export interface TrackerDb {
  /** True when there are no members yet: the database needs its seed. */
  isEmpty(): boolean;
  /** Runs fn in a transaction: if it throws, nothing it wrote is kept. */
  transaction<T>(fn: () => T): T;
  close(): void;

  members(): Member[];
  member(id: string): Member | undefined;
  insertMember(member: Member): void;

  /** Every project, with its issue counts per status. */
  projects(): Project[];
  projectByKey(key: string): Project | undefined;
  projectById(id: string): Project | undefined;
  insertProject(project: Omit<Project, "counts">): void;

  /** One project's issues: most urgent first, then by number. */
  issuesOfProject(projectId: string): Issue[];
  /** Issues assigned to a member that are not done, every project: most urgent first. */
  openIssuesAssignedTo(memberId: string): Issue[];
  issueById(id: string): Issue | undefined;
  issueByRef(ref: string): Issue | undefined;
  /** Who made the latest change (creation counts as a change). */
  lastUpdaterOf(issueId: string): string | undefined;
  /** Case-insensitive search on ref and title: exact ref first, then title prefix, then contains. */
  searchIssues(query: string, limit: number): Issue[];
  /** Creates the issue with the project's next number: WEB-14. */
  insertIssue(input: CreateIssueInput, by: string, at: string): Issue;
  /** Replaces every editable field (an absent optional field is cleared), version + 1. */
  updateIssue(id: string, fields: IssueDraft, by: string, at: string): Issue;
  /** Changes the status only, version + 1. */
  moveIssue(id: string, status: Status, by: string, at: string): Issue;

  /** One issue's comments, oldest first. */
  commentsOf(issueId: string): Comment[];
  /** Adds the comment and increments the issue's commentCount (not its version: a comment is not an edit). */
  insertComment(issueId: string, authorId: string, body: string, at: string): Comment;

  /** The latest activity, newest first. */
  activity(limit: number): Activity[];
  /** Records a line and keeps only the latest ACTIVITY_KEPT. */
  insertActivity(entry: ActivityInput): Activity;
}

const ISSUE_ORDER = `
  CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, number
`;

export function openDatabase(path: string, options: { readonly reset?: boolean } = {}): TrackerDb {
  const db: DatabaseSync = new Database(path);
  db.exec("PRAGMA foreign_keys = ON;");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  if (options.reset === true) db.exec(DROP);
  db.exec(TABLES);

  const sql = {
    countMembers: db.prepare("SELECT count(*) AS n FROM members"),
    members: db.prepare("SELECT id, name, initials, hue, role FROM members ORDER BY rowid"),
    member: db.prepare("SELECT id, name, initials, hue, role FROM members WHERE id = ?"),
    insertMember: db.prepare("INSERT INTO members (id, name, initials, hue, role) VALUES (?, ?, ?, ?, ?)"),

    projects: db.prepare("SELECT * FROM projects ORDER BY rowid"),
    projectByKey: db.prepare("SELECT * FROM projects WHERE key = ?"),
    projectById: db.prepare("SELECT * FROM projects WHERE id = ?"),
    counts: db.prepare("SELECT status, count(*) AS n FROM issues WHERE project_id = ? GROUP BY status"),
    insertProject: db.prepare("INSERT INTO projects (id, key, name, description) VALUES (?, ?, ?, ?)"),
    takeNumber: db.prepare("UPDATE projects SET next_number = next_number + 1 WHERE id = ? RETURNING next_number - 1 AS number"),

    issuesOfProject: db.prepare(`SELECT * FROM issues WHERE project_id = ? ORDER BY ${ISSUE_ORDER}`),
    openAssigned: db.prepare(`SELECT * FROM issues WHERE assignee_id = ? AND status <> 'done' ORDER BY ${ISSUE_ORDER}, project_id`),
    issueById: db.prepare("SELECT * FROM issues WHERE id = ?"),
    issueByRef: db.prepare("SELECT * FROM issues WHERE ref = ? COLLATE NOCASE"),
    // SQLite's lower() and LIKE only fold ASCII letters: enough for refs and English titles.
    search: db.prepare(`
      SELECT *, CASE
          WHEN lower(ref) = :query THEN 0
          WHEN lower(title) LIKE :prefix ESCAPE '!' THEN 1
          ELSE 2
        END AS rank
      FROM issues
      WHERE lower(ref) LIKE :contains ESCAPE '!' OR lower(title) LIKE :contains ESCAPE '!'
      ORDER BY rank, project_id, number
      LIMIT :limit
    `),
    nextIssueRow: db.prepare("SELECT coalesce(max(rowid), 0) + 1 AS n FROM issues"),
    insertIssue: db.prepare(`
      INSERT INTO issues (id, project_id, number, ref, title, description, status, priority, points, assignee_id, due,
                          created_by, created_at, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateIssue: db.prepare(`
      UPDATE issues SET title = ?, description = ?, status = ?, priority = ?, points = ?, assignee_id = ?, due = ?,
                        updated_by = ?, updated_at = ?, version = version + 1
      WHERE id = ?
    `),
    moveIssue: db.prepare("UPDATE issues SET status = ?, updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?"),

    commentsOf: db.prepare("SELECT * FROM comments WHERE issue_id = ? ORDER BY created_at, rowid"),
    nextCommentRow: db.prepare("SELECT coalesce(max(rowid), 0) + 1 AS n FROM comments"),
    insertComment: db.prepare("INSERT INTO comments (id, issue_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)"),
    countComment: db.prepare("UPDATE issues SET comment_count = comment_count + 1 WHERE id = ?"),

    activity: db.prepare("SELECT * FROM activity ORDER BY at DESC, rowid DESC LIMIT ?"),
    nextActivityRow: db.prepare("SELECT coalesce(max(rowid), 0) + 1 AS n FROM activity"),
    insertActivity: db.prepare(`
      INSERT INTO activity (id, at, actor_id, issue_id, issue_ref, issue_title, kind, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    trimActivity: db.prepare(`
      DELETE FROM activity WHERE rowid NOT IN (SELECT rowid FROM activity ORDER BY at DESC, rowid DESC LIMIT ${ACTIVITY_KEPT})
    `),
  };

  const nextRow = (statement: StatementSync): number => one<{ n: number }>(statement)?.n ?? 1;

  function withCounts(row: ProjectRow): Project {
    const counts = { todo: 0, doing: 0, review: 0, done: 0 };
    for (const { status, n } of all<{ status: Status; n: number }>(sql.counts, row.id)) counts[status] = n;
    return { id: row.id, key: row.key, name: row.name, description: row.description, counts };
  }

  function issueOrThrow(id: string): Issue {
    const row = one<IssueRow>(sql.issueById, id);
    if (row === undefined) throw new Error(`[tracker] no issue with the id ${id}. Fix: check that it exists before changing it.`);
    return toIssue(row);
  }

  function transaction<T>(fn: () => T): T {
    // Nested calls join the outer transaction (SQLite has no nested BEGIN).
    if (db.isTransaction) return fn();
    db.exec("BEGIN");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  // Escapes LIKE's wildcards so "50%" searches for "50%".
  const likeEscape = (text: string): string => text.replace(/[!%_]/g, (character) => `!${character}`);

  return {
    isEmpty: () => (one<{ n: number }>(sql.countMembers)?.n ?? 0) === 0,
    transaction,
    close: () => db.close(),

    members: () => all<Member>(sql.members).map((row) => ({ ...row })),
    member: (id) => {
      const row = one<Member>(sql.member, id);
      return row === undefined ? undefined : { ...row };
    },
    insertMember: (member) => void sql.insertMember.run(member.id, member.name, member.initials, member.hue, member.role),

    projects: () => all<ProjectRow>(sql.projects).map(withCounts),
    projectByKey: (key) => {
      const row = one<ProjectRow>(sql.projectByKey, key);
      return row === undefined ? undefined : withCounts(row);
    },
    projectById: (id) => {
      const row = one<ProjectRow>(sql.projectById, id);
      return row === undefined ? undefined : withCounts(row);
    },
    insertProject: (project) => void sql.insertProject.run(project.id, project.key, project.name, project.description),

    issuesOfProject: (projectId) => all<IssueRow>(sql.issuesOfProject, projectId).map(toIssue),
    openIssuesAssignedTo: (memberId) => all<IssueRow>(sql.openAssigned, memberId).map(toIssue),
    issueById: (id) => {
      const row = one<IssueRow>(sql.issueById, id);
      return row === undefined ? undefined : toIssue(row);
    },
    issueByRef: (ref) => {
      const row = one<IssueRow>(sql.issueByRef, ref);
      return row === undefined ? undefined : toIssue(row);
    },
    lastUpdaterOf: (issueId) => one<IssueRow>(sql.issueById, issueId)?.updated_by,
    searchIssues: (query, limit) => {
      const text = query.trim().toLowerCase();
      const escaped = likeEscape(text);
      const rows = sql.search.all({ query: text, prefix: `${escaped}%`, contains: `%${escaped}%`, limit }) as unknown as IssueRow[];
      return rows.map(toIssue);
    },
    insertIssue: (input, by, at) =>
      transaction(() => {
        const project = one<ProjectRow>(sql.projectById, input.projectId);
        if (project === undefined) {
          throw new Error(`[tracker] insertIssue: no project with the id ${input.projectId}. Fix: check the project before inserting.`);
        }
        const number = one<{ number: number }>(sql.takeNumber, project.id)?.number ?? 1;
        const id = `issue-${nextRow(sql.nextIssueRow)}`;
        sql.insertIssue.run(
          id,
          project.id,
          number,
          `${project.key}-${number}`,
          input.title,
          input.description,
          input.status,
          input.priority,
          input.points ?? null,
          input.assigneeId ?? null,
          input.due ?? null,
          by,
          at,
          by,
          at,
        );
        return issueOrThrow(id);
      }),
    updateIssue: (id, fields, by, at) => {
      sql.updateIssue.run(
        fields.title,
        fields.description,
        fields.status,
        fields.priority,
        fields.points ?? null,
        fields.assigneeId ?? null,
        fields.due ?? null,
        by,
        at,
        id,
      );
      return issueOrThrow(id);
    },
    moveIssue: (id, status, by, at) => {
      sql.moveIssue.run(status, by, at, id);
      return issueOrThrow(id);
    },

    commentsOf: (issueId) => all<CommentRow>(sql.commentsOf, issueId).map(toComment),
    insertComment: (issueId, authorId, body, at) =>
      transaction(() => {
        const id = `comment-${nextRow(sql.nextCommentRow)}`;
        sql.insertComment.run(id, issueId, authorId, body, at);
        sql.countComment.run(issueId);
        return { id, issueId, authorId, body, createdAt: at };
      }),

    activity: (limit) => all<ActivityRow>(sql.activity, limit).map(toActivity),
    insertActivity: (entry) =>
      transaction(() => {
        const id = `activity-${nextRow(sql.nextActivityRow)}`;
        sql.insertActivity.run(id, entry.at, entry.actorId, entry.issueId, entry.issueRef, entry.issueTitle, entry.kind, entry.status ?? null);
        sql.trimActivity.run();
        return { id, ...entry };
      }),
  };
}
