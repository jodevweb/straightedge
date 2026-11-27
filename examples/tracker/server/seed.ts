// The demo data: 4 members, 2 projects, 25 issues, a few comments, and the activity they produced.
//
//   if (db.isEmpty()) seed(db);                  // first start, --reset, and every test (":memory:")
//   seed(db, new Date("2026-03-02T12:00:00Z"));  // dates are relative to "now": some issues overdue, some due soon
//
// Deterministic: the same "now" gives the same data. Issues are numbered in the order of the lists below
// (WEB-1 is "Pricing page shows the old annual discount", MOB-1 "App crashes when...").

import type { Member, Priority, Status } from "../shared/schemas.ts";
import type { ActivityInput, TrackerDb } from "./db.ts";

export const MEMBERS: readonly Member[] = [
  { id: "m-ana", name: "Ana Lima", initials: "AL", hue: 212, role: "Lead" },
  { id: "m-ben", name: "Ben Carter", initials: "BC", hue: 24, role: "Backend" },
  { id: "m-chloe", name: "Chloé Martin", initials: "CM", hue: 318, role: "Design" },
  { id: "m-dev", name: "Dev Patel", initials: "DP", hue: 152, role: "Frontend" },
];

export const PROJECTS = [
  { id: "p-web", key: "WEB", name: "Website", description: "The marketing site and docs." },
  { id: "p-mob", key: "MOB", name: "Mobile app", description: "iOS and Android client." },
] as const;

type Who = "ana" | "ben" | "chloe" | "dev";

interface SeedIssue {
  readonly title: string;
  readonly description?: string;
  readonly status: Status;
  readonly priority: Priority;
  readonly points?: number;
  readonly assignee?: Who;
  readonly createdBy: Who;
  /** Created this many days before now. */
  readonly ageDays: number;
  /** Due this many days after today (negative: overdue). */
  readonly dueInDays?: number;
}

const WEB: readonly SeedIssue[] = [
  { title: "Pricing page shows the old annual discount", description: "The banner still says 20%; it is 15% since the 1st.", status: "doing", priority: "high", points: 3, assignee: "dev", createdBy: "ana", ageDays: 6, dueInDays: 2 },
  { title: "Docs search returns nothing for words with accents", description: "Searching \"café\" finds nothing, \"cafe\" finds the page.", status: "todo", priority: "medium", points: 5, assignee: "ben", createdBy: "chloe", ageDays: 12, dueInDays: 9 },
  { title: "Redesign the hero section for the spring launch", status: "review", priority: "high", points: 8, assignee: "chloe", createdBy: "ana", ageDays: 20, dueInDays: -1 },
  { title: "Add dark mode to the docs", status: "todo", priority: "low", points: 5, assignee: "dev", createdBy: "dev", ageDays: 30 },
  { title: "Contact form accepts empty email addresses", status: "done", priority: "urgent", points: 2, assignee: "ben", createdBy: "ana", ageDays: 9 },
  { title: "Broken links in the API reference after the rename", description: "About 40 links still point to /v1/.", status: "todo", priority: "high", points: 2, assignee: "dev", createdBy: "ben", ageDays: 5, dueInDays: -3 },
  { title: "Cookie banner covers the footer on small screens", status: "doing", priority: "medium", points: 1, assignee: "chloe", createdBy: "dev", ageDays: 4 },
  { title: "Move the blog to static generation", description: "Build time is fine; the goal is to drop the CMS server.", status: "todo", priority: "medium", points: 13, assignee: "ben", createdBy: "ana", ageDays: 25, dueInDays: 21 },
  { title: "Lighthouse score below 80 on the home page", status: "review", priority: "high", points: 5, assignee: "dev", createdBy: "ana", ageDays: 8, dueInDays: 1 },
  { title: "Write the changelog page", status: "done", priority: "low", points: 2, assignee: "ana", createdBy: "ana", ageDays: 15 },
  { title: "Newsletter signup returns 500 when the list is full", description: "The provider answers 429; we turn it into a 500.", status: "doing", priority: "urgent", points: 3, assignee: "ben", createdBy: "chloe", ageDays: 3, dueInDays: -2 },
  { title: "Replace stock photos on the about page", status: "todo", priority: "low", createdBy: "chloe", ageDays: 18 },
  { title: "Set up preview deploys for pull requests", status: "done", priority: "medium", points: 3, assignee: "ana", createdBy: "ben", ageDays: 22 },
];

const MOB: readonly SeedIssue[] = [
  { title: "App crashes when the photo library permission is denied", description: "iOS 18 only. Stack trace in the crash report.", status: "doing", priority: "urgent", points: 5, assignee: "dev", createdBy: "ben", ageDays: 2, dueInDays: 1 },
  { title: "Push notifications arrive twice on Android 15", status: "todo", priority: "high", points: 3, assignee: "ben", createdBy: "ana", ageDays: 10, dueInDays: -4 },
  { title: "Onboarding: skip button is hard to reach", status: "review", priority: "medium", points: 2, assignee: "chloe", createdBy: "dev", ageDays: 7 },
  { title: "Offline mode for the issue list", description: "Read-only first: show the last synced list with a banner.", status: "todo", priority: "medium", points: 13, assignee: "dev", createdBy: "ana", ageDays: 28, dueInDays: 30 },
  { title: "Login with a magic link", status: "doing", priority: "high", points: 8, assignee: "ben", createdBy: "ana", ageDays: 14, dueInDays: 6 },
  { title: "Settings screen ignores the system font size", status: "todo", priority: "medium", points: 3, assignee: "chloe", createdBy: "chloe", ageDays: 11 },
  { title: "Upgrade the React Native version", status: "todo", priority: "low", points: 5, createdBy: "dev", ageDays: 35 },
  { title: "Splash screen flickers on cold start", status: "done", priority: "low", points: 1, assignee: "dev", createdBy: "chloe", ageDays: 16 },
  { title: "Crash reports are missing the app version", status: "done", priority: "high", points: 2, assignee: "ben", createdBy: "dev", ageDays: 13 },
  { title: "Design the empty states", status: "review", priority: "low", points: 3, assignee: "chloe", createdBy: "ana", ageDays: 9, dueInDays: -1 },
  { title: "Deep links open the home screen instead of the issue", status: "todo", priority: "high", points: 3, assignee: "dev", createdBy: "ben", ageDays: 4, dueInDays: 4 },
  { title: "Battery drain when the app is in the background", description: "Location updates keep running after sign-out.", status: "todo", priority: "urgent", points: 8, assignee: "ana", createdBy: "ben", ageDays: 1, dueInDays: 3 },
];

const COMMENTS: readonly { readonly ref: string; readonly by: Who; readonly body: string; readonly hoursAgo: number }[] = [
  { ref: "WEB-1", by: "ana", body: "Marketing confirmed the new rate: 15% on annual plans.", hoursAgo: 30 },
  { ref: "WEB-1", by: "dev", body: "Fixed locally, waiting for the copy review.", hoursAgo: 5 },
  { ref: "WEB-11", by: "ben", body: "Reproduced. We should show \"Try again later\" instead of an error page.", hoursAgo: 20 },
  { ref: "MOB-1", by: "dev", body: "It is the new limited-access mode: we only handle granted and denied.", hoursAgo: 26 },
  { ref: "MOB-1", by: "ben", body: "Can we ship a hotfix before Friday?", hoursAgo: 3 },
  { ref: "MOB-10", by: "chloe", body: "First drafts are in the design file, page \"Empty states\".", hoursAgo: 40 },
];

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** "2026-11-06", in the server's time zone: what the user calls today. */
function localDate(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function seed(db: TrackerDb, now: Date = new Date()): void {
  const memberId = (who: Who): string => `m-${who}`;
  const at = (msAgo: number): string => new Date(now.getTime() - msAgo).toISOString();
  const activity: ActivityInput[] = [];

  db.transaction(() => {
    for (const member of MEMBERS) db.insertMember(member);
    for (const project of PROJECTS) db.insertProject(project);

    const lists: readonly (readonly [string, readonly SeedIssue[]])[] = [
      ["p-web", WEB],
      ["p-mob", MOB],
    ];
    for (const [projectId, issues] of lists) {
      for (const seedIssue of issues) {
        const createdAt = at(seedIssue.ageDays * DAY);
        const created = db.insertIssue(
          {
            projectId,
            title: seedIssue.title,
            description: seedIssue.description ?? "",
            status: "todo",
            priority: seedIssue.priority,
            ...(seedIssue.points === undefined ? {} : { points: seedIssue.points }),
            ...(seedIssue.assignee === undefined ? {} : { assigneeId: memberId(seedIssue.assignee) }),
            ...(seedIssue.dueInDays === undefined ? {} : { due: localDate(new Date(now.getTime() + seedIssue.dueInDays * DAY)) }),
          },
          memberId(seedIssue.createdBy),
          createdAt,
        );
        const line = { issueId: created.id, issueRef: created.ref, issueTitle: created.title };
        activity.push({ ...line, at: createdAt, actorId: memberId(seedIssue.createdBy), kind: "created" });
        // Started work went through the board: a real move (version 2), by the assignee, halfway since creation.
        if (seedIssue.status !== "todo") {
          const mover = memberId(seedIssue.assignee ?? seedIssue.createdBy);
          const movedAt = at((seedIssue.ageDays * DAY) / 2);
          db.moveIssue(created.id, seedIssue.status, mover, movedAt);
          activity.push({ ...line, at: movedAt, actorId: mover, kind: "moved", status: seedIssue.status });
        }
      }
    }

    for (const comment of COMMENTS) {
      const issue = db.issueByRef(comment.ref);
      if (issue === undefined) throw new Error(`[tracker] seed: the comment targets ${comment.ref}, which the seed does not create. Fix: correct the ref.`);
      const createdAt = at(comment.hoursAgo * HOUR);
      db.insertComment(issue.id, memberId(comment.by), comment.body, createdAt);
      activity.push({ at: createdAt, actorId: memberId(comment.by), issueId: issue.id, issueRef: issue.ref, issueTitle: issue.title, kind: "commented" });
    }

    // Oldest first, so the feed (newest first, latest 50) reads like what happened.
    activity.sort((a, b) => a.at.localeCompare(b.at));
    for (const entry of activity) db.insertActivity(entry);
  });
}
