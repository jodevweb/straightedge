// The Tracker server, over real HTTP, through the same typed client the browser uses.
// Every test starts its own server on a fresh in-memory database with the demo data (seed.ts): Ana Lima, Ben
// Carter, Chloé Martin, Dev Patel; projects WEB (13 issues) and MOB (12 issues).

import { test, after } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { ApiError, connect } from "straightedge";
import { authApi, devApi, issuesApi, projectsApi } from "../../examples/tracker/shared/api.ts";
import type { Issue } from "../../examples/tracker/shared/schemas.ts";
import { createTrackerServer } from "../../examples/tracker/server/app.ts";
import type { TrackerServerOptions } from "../../examples/tracker/server/app.ts";

// --- A browser for each tab ---------------------------------------------------------------
// A browser keeps cookies; Node's fetch does not. This wrapper gives every simulated tab its own cookie jar,
// chosen by the tab's client id (the x-straightedge-client header the client sends, or ?client= on the event
// stream). The server code under test is untouched.

const realFetch = globalThis.fetch;
const jars = new Map<string, Map<string, string>>();

globalThis.fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const headers = new Headers(init.headers);
  const tab = headers.get("x-straightedge-client") ?? url.searchParams.get("client");
  if (tab === null) return realFetch(input, init);
  const jar = jars.get(tab) ?? new Map<string, string>();
  jars.set(tab, jar);
  if (jar.size > 0) headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
  const response = await realFetch(input, { ...init, headers });
  for (const line of response.headers.getSetCookie()) {
    const [pair = "", ...attributes] = line.split(";").map((part) => part.trim());
    const index = pair.indexOf("=");
    const name = pair.slice(0, index);
    if (attributes.includes("Max-Age=0")) jar.delete(name);
    else jar.set(name, pair.slice(index + 1));
  }
  return response;
};
after(() => {
  globalThis.fetch = realFetch;
});

// --- Helpers ------------------------------------------------------------------------------

let tabCount = 0;

/** A fresh Tracker server for one test, stopped when the test ends. Chaos never waits in tests. */
async function startTracker(t: TestContext, options: Partial<TrackerServerOptions> = {}) {
  const tracker = createTrackerServer({ dbPath: ":memory:", log: false, searchDelayMs: 0, chaos: { flakyLatencyMs: 0 }, ...options });
  const { url } = await tracker.listen({ port: 0 });
  const stopListening: (() => void)[] = [];
  t.after(async () => {
    for (const stop of stopListening) stop();
    await tracker.close();
  });

  /** A new browser tab: the four typed clients, with their own client id and cookie jar. */
  function openTab(name: string) {
    const clientId = `${name}-${++tabCount}`;
    const options = { baseUrl: `${url}/api`, clientId };
    return {
      clientId,
      auth: connect(authApi, options),
      projects: connect(projectsApi, options),
      issues: connect(issuesApi, options),
      dev: connect(devApi, options),
    };
  }

  /** A tab where this member signed in. */
  async function signedIn(memberId: string) {
    const tab = openTab(memberId);
    await tab.auth.signIn({ memberId });
    return tab;
  }

  /** Listens until the test ends (live streams must close before the server does). */
  function keep(stop: () => void): void {
    stopListening.push(stop);
  }

  /** Waits until n live streams are open, so events published next are not missed. */
  const streamsOpen = (n: number) => until(() => tracker.app.streamCount() === n);

  return { tracker, url, openTab, signedIn, keep, streamsOpen };
}

/** The ApiError a call fails with (the test fails if the call succeeds). */
async function failure(call: Promise<unknown>): Promise<ApiError> {
  try {
    await call;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  assert.fail("The call succeeded, but it was expected to fail.");
}

/** Polls a condition (live events arrive asynchronously). */
async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) assert.fail(`Condition not met within ${timeoutMs} ms.`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A raw POST, as curl would send it: no client-side validation in the way. */
async function post(url: string, path: string, body: unknown, clientId: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${url}/api/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-straightedge-client": clientId },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const refs = (issues: readonly Issue[]): string[] => issues.map((issue) => issue.ref);

const newIssue = {
  projectId: "p-web",
  title: "Footer links overlap on tablets",
  description: "",
  status: "todo",
  priority: "medium",
} as const;

// --- Sessions -----------------------------------------------------------------------------

test("without a session, only auth answers; everything else is 401 Sign in first.", async (t) => {
  const { openTab } = await startTracker(t);
  const visitor = openTab("visitor");

  assert.deepEqual(await visitor.auth.me({}), {});
  assert.deepEqual(
    (await visitor.auth.members({})).map((member) => member.name),
    ["Ana Lima", "Ben Carter", "Chloé Martin", "Dev Patel"],
  );

  for (const call of [visitor.projects.list({}), visitor.issues.byProject({ projectKey: "WEB" }), visitor.dev.chaos({})]) {
    const error = await failure(call);
    assert.equal(error.status, 401);
    assert.deepEqual(error.errors, { "": "Sign in first." });
  }
});

test("signing in sets a signed httpOnly cookie for 30 days; signing out ends the session", async (t) => {
  const { url, openTab } = await startTracker(t);
  const tab = openTab("ben");

  const signIn = await fetch(`${url}/api/auth/signIn`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-straightedge-client": tab.clientId },
    body: JSON.stringify({ memberId: "m-ben" }),
  });
  assert.match(signIn.headers.get("set-cookie") ?? "", /^tracker_session=m-ben\.[\w-]+; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax$/);

  assert.equal((await tab.auth.me({})).member?.name, "Ben Carter");
  assert.equal((await tab.projects.list({})).length, 2);

  assert.deepEqual(await tab.auth.signOut({}), { ok: true });
  assert.deepEqual(await tab.auth.me({}), {});
  assert.equal((await failure(tab.projects.list({}))).status, 401);
});

test("signing in as someone who does not exist is a field error", async (t) => {
  const { openTab } = await startTracker(t);
  const error = await failure(openTab("ghost").auth.signIn({ memberId: "m-nobody" }));
  assert.equal(error.status, 400);
  assert.deepEqual(error.errors, { memberId: "Unknown member." });
});

// --- Reading ------------------------------------------------------------------------------

test("the overview: projects with their counts per status, and the activity feed newest first", async (t) => {
  const { signedIn } = await startTracker(t);
  const ana = await signedIn("m-ana");

  const projects = await ana.projects.list({});
  assert.deepEqual(
    projects.map((project) => [project.key, project.name, project.counts]),
    [
      ["WEB", "Website", { todo: 5, doing: 3, review: 2, done: 3 }],
      ["MOB", "Mobile app", { todo: 6, doing: 2, review: 2, done: 2 }],
    ],
  );

  const activity = await ana.projects.activity({});
  // The seed's history: 25 creations, 14 moves out of "To do", 6 comments (the feed keeps the latest 50).
  assert.equal(activity.length, 45);
  assert.equal(`${activity[0]?.kind} ${activity[0]?.issueRef}`, "commented MOB-1"); // Ben, 3 hours ago
  const times = activity.map((line) => line.at);
  assert.deepEqual(times, [...times].sort().reverse());
});

test("a board: every issue of the project, most urgent first", async (t) => {
  const { signedIn } = await startTracker(t);
  const ana = await signedIn("m-ana");

  const board = await ana.issues.byProject({ projectKey: "WEB" });
  assert.equal(board.length, 13);
  assert.ok(board.every((issue) => issue.projectId === "p-web"));
  assert.deepEqual(refs(board).slice(0, 2), ["WEB-5", "WEB-11"]); // the two urgent ones

  // Absent optional fields are left out (not null): WEB-12 has no points, no assignee, no due date.
  const unassigned = board.find((issue) => issue.ref === "WEB-12");
  assert.ok(unassigned !== undefined);
  assert.equal("assigneeId" in unassigned, false);
  assert.equal("points" in unassigned, false);
});

test("my issues: open ones assigned to me, every project, most urgent first", async (t) => {
  const { signedIn } = await startTracker(t);
  const ben = await signedIn("m-ben");
  assert.deepEqual(refs(await ben.issues.mine({})), ["WEB-11", "MOB-2", "MOB-5", "WEB-2", "WEB-8"]);
});

test("unknown project key or issue ref: 404 naming what was asked", async (t) => {
  const { signedIn } = await startTracker(t);
  const ana = await signedIn("m-ana");

  const noProject = await failure(ana.issues.byProject({ projectKey: "NOPE" }));
  assert.equal(noProject.status, 404);
  assert.deepEqual(noProject.errors, { "": "No project with the key NOPE." });

  const noIssue = await failure(ana.issues.get({ ref: "WEB-999" }));
  assert.equal(noIssue.status, 404);
  assert.deepEqual(noIssue.errors, { "": "No issue WEB-999." });
});

test("search: exact ref first, then titles starting with the query, then titles containing it; 8 at most", async (t) => {
  const { signedIn } = await startTracker(t);
  const ana = await signedIn("m-ana");

  // "Crash reports are missing..." starts with it; "App crashes when..." only contains it. Case does not matter.
  assert.deepEqual(refs(await ana.issues.search({ query: "CRASH" })), ["MOB-9", "MOB-1"]);
  // MOB-1 is the exact ref; MOB-10, 11, 12 only contain "mob-1".
  assert.deepEqual(refs(await ana.issues.search({ query: "mob-1" })), ["MOB-1", "MOB-10", "MOB-11", "MOB-12"]);
  assert.equal((await ana.issues.search({ query: "e" })).length, 8);
  assert.deepEqual(await ana.issues.search({ query: "no such words" }), []);
});

// --- Creating -----------------------------------------------------------------------------

test("creating an issue gives it the project's next ref, version 1, and tells every tab", async (t) => {
  const { signedIn, keep, streamsOpen } = await startTracker(t);
  const ana = await signedIn("m-ana");
  const activity: string[] = [];
  keep(ana.projects.on("activityAdded", (line) => activity.push(`${line.kind} ${line.issueRef}`)));
  await streamsOpen(1);

  const created = await ana.issues.create({ ...newIssue, assigneeId: "m-dev", points: 2 });
  assert.equal(created.ref, "WEB-14");
  assert.equal(created.version, 1);
  assert.equal(created.createdBy, "m-ana");
  assert.equal(created.assigneeId, "m-dev");
  await until(() => activity.length === 1);
  assert.deepEqual(activity, ["created WEB-14"]);
  assert.equal((await ana.issues.get({ ref: "WEB-14" })).issue.title, "Footer links overlap on tablets");
});

test("creating checks what only the server knows: does the project exist, does the member exist", async (t) => {
  const { signedIn } = await startTracker(t);
  const ana = await signedIn("m-ana");

  const noProject = await failure(ana.issues.create({ ...newIssue, projectId: "p-nope" }));
  assert.equal(noProject.status, 400);
  assert.deepEqual(noProject.errors, { projectId: "Unknown project." });

  const noMember = await failure(ana.issues.create({ ...newIssue, assigneeId: "m-nobody" }));
  assert.equal(noMember.status, 400);
  assert.deepEqual(noMember.errors, { assigneeId: "Unknown member." });
});

test("the server re-validates every input with the shared schemas, whatever the client did", async (t) => {
  const { url, signedIn } = await startTracker(t);
  const ana = await signedIn("m-ana");

  // The typed client refuses to send it at all...
  const local = await failure(ana.issues.create({ ...newIssue, title: "Hi" }));
  assert.match(local.message, /no request was sent/);
  assert.deepEqual(local.errors, { title: "A title needs at least 3 characters." });

  // ...and a raw request (curl, a buggy client) gets the same answer from the server.
  const tooShort = await post(url, "issues/create", { ...newIssue, title: "Hi" }, ana.clientId);
  assert.equal(tooShort.status, 400);
  assert.deepEqual(tooShort.body, {
    message: "Invalid input: title: A title needs at least 3 characters.",
    errors: { title: "A title needs at least 3 characters." },
  });

  // The cross-field rule too: urgent work needs an owner.
  const urgent = await post(url, "issues/create", { ...newIssue, priority: "urgent" }, ana.clientId);
  assert.equal(urgent.status, 400);
  assert.deepEqual((urgent.body as { errors: unknown }).errors, { assigneeId: "An urgent issue needs someone assigned." });
});

// --- Changing -----------------------------------------------------------------------------

test("an update replaces every field, bumps the version, and clears what was left out", async (t) => {
  const { signedIn } = await startTracker(t);
  const ana = await signedIn("m-ana");
  const { issue } = await ana.issues.get({ ref: "WEB-1" });

  const updated = await ana.issues.update({
    id: issue.id,
    version: issue.version,
    title: "Pricing page shows the old discount",
    description: issue.description,
    status: issue.status,
    priority: "medium",
    assigneeId: "m-chloe",
    // points and due left out: cleared
  });
  assert.equal(updated.version, issue.version + 1);
  assert.equal(updated.priority, "medium");
  assert.equal(updated.assigneeId, "m-chloe");
  assert.equal("points" in updated, false);
  assert.equal("due" in updated, false);
});

test("an update based on an old version is refused with 409, naming who changed the issue", async (t) => {
  const { signedIn } = await startTracker(t);
  const ana = await signedIn("m-ana");
  const ben = await signedIn("m-ben");

  const { issue: anasCopy } = await ana.issues.get({ ref: "WEB-1" });
  const moved = await ben.issues.move({ id: anasCopy.id, version: anasCopy.version, status: "review" });
  assert.equal(moved.version, anasCopy.version + 1);

  const conflict = await failure(ana.issues.update({ ...anasCopy, title: "Pricing page shows the old discount" }));
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.errors, { "": "Ben Carter changed this issue meanwhile. Reload it to see the changes." });

  // Ben's own stale tab gets told it was him.
  const ownConflict = await failure(ben.issues.move({ id: anasCopy.id, version: anasCopy.version, status: "done" }));
  assert.deepEqual(ownConflict.errors, { "": "You changed this issue in another tab meanwhile. Reload it to see the changes." });

  // Nothing was written by the refused changes.
  assert.equal((await ana.issues.get({ ref: "WEB-1" })).issue.status, "review");
});

test("a move reaches every tab live; the tab that made it knows it was its own", async (t) => {
  const { signedIn, keep, streamsOpen } = await startTracker(t);
  const ana = await signedIn("m-ana");
  const ben = await signedIn("m-ben");
  const seen: string[] = [];
  keep(ana.issues.on("issueChanged", (issue, { fromThisTab }) => seen.push(`Ana's tab: ${issue.ref} ${issue.status} fromThisTab=${fromThisTab}`)));
  keep(ben.issues.on("issueChanged", (issue, { fromThisTab }) => seen.push(`Ben's tab: ${issue.ref} ${issue.status} fromThisTab=${fromThisTab}`)));
  const feed: string[] = [];
  keep(ana.projects.on("activityAdded", (line) => feed.push(`${line.actorId} ${line.kind} ${line.issueRef} → ${line.status ?? ""}`)));
  await streamsOpen(2);

  const { issue } = await ben.issues.get({ ref: "MOB-2" });
  await ben.issues.move({ id: issue.id, version: issue.version, status: "doing" });

  await until(() => seen.length === 2 && feed.length === 1);
  assert.deepEqual(seen.sort(), ["Ana's tab: MOB-2 doing fromThisTab=false", "Ben's tab: MOB-2 doing fromThisTab=true"]);
  assert.deepEqual(feed, ["m-ben moved MOB-2 → doing"]);
});

test("comments: added last, counted on the issue (version unchanged), and in the feed", async (t) => {
  const { signedIn, keep, streamsOpen } = await startTracker(t);
  const chloe = await signedIn("m-chloe");
  const events: string[] = [];
  keep(chloe.issues.on("commentAdded", (comment) => events.push(`comment: ${comment.body}`)));
  keep(chloe.issues.on("issueChanged", (issue) => events.push(`issue: ${issue.ref} has ${issue.commentCount} comments`)));
  await streamsOpen(1);

  const before = await chloe.issues.get({ ref: "WEB-1" });
  assert.equal(before.comments.length, 2);
  await chloe.issues.addComment({ issueId: before.issue.id, body: "  The new banner is in the design file.  " });

  const after = await chloe.issues.get({ ref: "WEB-1" });
  assert.equal(after.comments.at(-1)?.body, "The new banner is in the design file."); // trimmed by the shared schema
  assert.equal(after.issue.commentCount, 3);
  assert.equal(after.issue.version, before.issue.version);
  await until(() => events.length === 2);
  assert.deepEqual(events, ["comment: The new banner is in the design file.", "issue: WEB-1 has 3 comments"]);
  assert.equal((await chloe.projects.activity({}))[0]?.kind, "commented");
});

// --- Chaos mode ---------------------------------------------------------------------------

test("chaos down: every change fails with 503, reads still work, and every tab hears the mode change", async (t) => {
  const { signedIn, keep, streamsOpen } = await startTracker(t);
  const ana = await signedIn("m-ana");
  const ben = await signedIn("m-ben");
  const heard: string[] = [];
  keep(ben.dev.on("chaosChanged", ({ mode }) => heard.push(mode)));
  await streamsOpen(1);

  assert.deepEqual(await ana.dev.setChaos({ mode: "down" }), { mode: "down" });
  await until(() => heard.length === 1);
  assert.deepEqual(heard, ["down"]);
  assert.deepEqual(await ben.dev.chaos({}), { mode: "down" });

  const { issue } = await ana.issues.get({ ref: "WEB-4" });
  const changes = [
    ana.issues.create(newIssue),
    ana.issues.move({ id: issue.id, version: issue.version, status: "doing" }),
    ana.issues.update({ ...issue, title: "Dark mode for the docs" }),
    ana.issues.addComment({ issueId: issue.id, body: "On it." }),
  ];
  for (const change of changes) {
    const error = await failure(change);
    assert.equal(error.status, 503);
    assert.deepEqual(error.errors, { "": "Simulated failure (chaos mode)." });
  }

  assert.equal((await ana.issues.byProject({ projectKey: "WEB" })).length, 13);
  assert.equal((await ana.issues.get({ ref: "WEB-4" })).issue.version, issue.version);

  await ana.dev.setChaos({ mode: "off" });
  assert.equal((await ana.issues.create(newIssue)).ref, "WEB-14");
});

test("chaos flaky: a change fails when the dice roll under 30%", async (t) => {
  let dice = 0;
  const { signedIn } = await startTracker(t, { chaos: { flakyLatencyMs: 0, random: () => dice } });
  const ana = await signedIn("m-ana");
  await ana.dev.setChaos({ mode: "flaky" });

  dice = 0.29;
  assert.equal((await failure(ana.issues.create(newIssue))).status, 503);
  dice = 0.3;
  assert.equal((await ana.issues.create(newIssue)).ref, "WEB-14");
});
