// The Tracker, used like a person would: the real client app, against the real server (in memory), in a DOM.
// One story, in order: Ana signs in, looks around, moves cards (also while the server is "down"), creates an
// issue, edits one that Ben changed meanwhile, and searches.
//
// The whole file shares one server and one app (stores are modules: one per process); each test starts from
// what the previous one left, like the next minute of the same session.

import { autoCleanup, installDom, render, screen, settle, user, within } from "straightedge/testing"; // FIRST: installs the DOM
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "straightedge";
import { authApi, issuesApi } from "../../examples/tracker/shared/api.ts";
import { createTrackerServer } from "../../examples/tracker/server/app.ts";
import type { TrackerServer } from "../../examples/tracker/server/app.ts";
import { pages } from "../../examples/tracker/client/features/pages/index.ts";

const { Pages } = pages.exports;

autoCleanup();

// --- The browser and the server ------------------------------------------------------------
// The app calls fetch("/api/..."), like in a browser. Node's fetch has no page to resolve "/api" against and
// no cookies; happy-dom's window.fetch has both (and streams the live events), so it becomes the global fetch.

const nodeFetch = globalThis.fetch;
let tracker: TrackerServer;
let apiUrl = "";

before(async () => {
  tracker = createTrackerServer({ dbPath: ":memory:", log: false, searchDelayMs: 0, chaos: { flakyLatencyMs: 0 } });
  const { url } = await tracker.listen({ port: 0 });
  apiUrl = `${url}/api`;
  const window = installDom({ url: `${url}/` });
  // Cast: happy-dom types its fetch with its own Request/Response classes; at run time they are what the app uses.
  globalThis.fetch = window.fetch.bind(window) as unknown as typeof fetch;
});

after(async () => {
  globalThis.fetch = nodeFetch;
  await tracker.close();
});

/** Ben, in another browser: his own cookies, his own client id. */
async function bensBrowser() {
  let cookie = "";
  const fetchWithCookies: typeof fetch = async (input, init = {}) => {
    const headers = new Headers(init.headers);
    if (cookie !== "") headers.set("cookie", cookie);
    const response = await nodeFetch(input, { ...init, headers });
    const session = response.headers.getSetCookie()[0];
    if (session !== undefined) cookie = session.split(";")[0] ?? "";
    return response;
  };
  const options = { baseUrl: apiUrl, clientId: "bens-tab", fetch: fetchWithCookies };
  await connect(authApi, options).signIn({ memberId: "m-ben" });
  return { issues: connect(issuesApi, options) };
}

/** Renders the app and waits until it has loaded what the current page needs. */
async function openApp(): Promise<void> {
  render(() => <Pages />);
  await settle();
}

const mainNav = () => within(screen.getByRole("navigation", { name: "Main" }));
const column = (name: string) => within(screen.getByRole("region", { name }));

// --- The story -------------------------------------------------------------------------------

test("Ana signs in by picking her name, and the overview shows the projects", async () => {
  await openApp();
  assert.ok(screen.getByText("This is a demo: there are no passwords. Pick who you want to be."));

  await user.click(screen.getByRole("button", { name: /Ana Lima/ }));
  await settle();

  assert.ok(screen.getByRole("heading", { name: "Overview" }));
  assert.equal(screen.getByText("Welcome back, Ana.").textContent, "Welcome back, Ana.");
  const projects = within(screen.getByRole("list", { name: "Projects" }));
  assert.ok(projects.getByText("Website"));
  assert.ok(projects.getByText("Mobile app"));
  assert.ok(screen.getByRole("region", { name: "Activity" }));
});

test("on the board, a card moves at once, then the server confirms it", async () => {
  await openApp();
  await user.click(mainNav().getByRole("link", { name: /Website/ }));
  await settle();
  assert.ok(screen.getByRole("heading", { name: "Website" }));
  assert.ok(column("To do").getByText("Docs search returns nothing for words with accents"));

  await user.click(screen.getByRole("button", { name: "Move WEB-2 to In progress" }));
  // Optimistic: already in its new column, saving, before the server has answered.
  assert.ok(column("In progress").getByText("Docs search returns nothing for words with accents"));
  assert.ok(column("In progress").getByText("Saving…"));

  await settle();
  assert.ok(column("In progress").getByText("Docs search returns nothing for words with accents"));
  assert.ok(column("In progress").queryByText("Saving…") === null, "the move is confirmed");
  assert.equal(tracker.db.issueByRef("WEB-2")?.status, "doing");
});

test("while the server is down, a move rolls back and says why", async () => {
  await openApp(); // still on the Website board
  await user.click(screen.getByRole("button", { name: "Down" }));
  await settle();

  await user.click(screen.getByRole("button", { name: "Move WEB-2 to In review" }));
  assert.ok(column("In review").getByText("Docs search returns nothing for words with accents"), "moved at once");

  await settle();
  assert.ok(column("In progress").getByText("Docs search returns nothing for words with accents"), "back where it was");
  const toast = within(screen.getByRole("alert"));
  assert.ok(toast.getByText("Could not move WEB-2 to In review: Simulated failure (chaos mode)."));

  await user.click(screen.getByRole("button", { name: "Off" }));
  await settle();
});

test("a new issue is checked as you type, by the same rules as the server", async () => {
  await openApp();
  await user.click(screen.getByRole("button", { name: "New issue" }));
  const dialog = within(screen.getByRole("dialog", { name: "New issue in Website" }));

  await user.click(dialog.getByRole("button", { name: "Create issue" }));
  assert.ok(dialog.getByText("Give the issue a title."));

  await user.type(dialog.getByLabel("Title"), "Fix the footer links");
  await user.select(dialog.getByLabel("Priority"), "Urgent");
  await user.click(dialog.getByRole("button", { name: "Create issue" }));
  assert.ok(dialog.getByText("An urgent issue needs someone assigned."), "the shared cross-field rule");

  await user.select(dialog.getByLabel("Assignee"), "Ben Carter");
  await user.click(dialog.getByRole("button", { name: "Create issue" }));
  await settle();

  assert.ok(screen.queryByRole("dialog") === null, "the dialog closed");
  assert.ok(column("To do").getByText("Fix the footer links"));
  assert.ok(screen.getByText("WEB-14 created."), "a toast confirms it");
});

test("editing an issue that Ben changed meanwhile: the form says so, and Reload brings his version", async () => {
  await openApp();
  await user.click(screen.getByRole("link", { name: "Pricing page shows the old annual discount" }));
  await settle();
  const form = within(screen.getByRole("form", { name: "Edit WEB-1" }));
  const save = form.getByRole("button", { name: "Save" });
  assert.ok(save.hasAttribute("disabled"), "nothing to save yet");

  await user.clear(form.getByLabel("Title"));
  await user.type(form.getByLabel("Title"), "Pricing page shows last year's discount");
  assert.ok(form.getByText("Unsaved changes"));

  // Meanwhile, in his own browser, Ben raises the priority.
  const ben = await bensBrowser();
  const { issue } = await ben.issues.get({ ref: "WEB-1" });
  await ben.issues.update({ ...issue, priority: "urgent", assigneeId: issue.assigneeId ?? "m-ben" });
  await settle();

  await user.click(save);
  await settle();
  assert.ok(form.getByText("Ben Carter changed this issue meanwhile. Reload it to see the changes."));

  await user.click(form.getByRole("button", { name: "Reload" }));
  await settle();
  const fresh = within(screen.getByRole("form", { name: "Edit WEB-1" }));
  assert.equal(fresh.getByLabel("Title").value, "Pricing page shows the old annual discount", "Ben's version");
  assert.equal(fresh.getByLabel("Priority").value, "urgent");
});

test("search finds an issue by its reference, and Enter opens it", async () => {
  await openApp();
  await user.type(screen.getByRole("combobox", { name: "Search issues" }), "MOB-3");
  await settle();
  // (A custom listbox, the ARIA pattern for a search box: getByRole("listbox") only returns a native <select>.)
  assert.ok(screen.getByRole("option", { name: /MOB-3/ }));

  await user.press("ArrowDown");
  await user.press("Enter");
  await settle();
  assert.ok(screen.getByRole("form", { name: "Edit MOB-3" }));
  assert.equal(screen.getByRole("combobox", { name: "Search issues" }).getAttribute("aria-expanded"), "false", "the results closed");
});

test("a card Ben moves in his browser moves on Ana's board too, live", async () => {
  await openApp();
  await user.click(mainNav().getByRole("link", { name: /Website/ }));
  await settle();
  assert.ok(column("To do").getByText("Move the blog to static generation"));

  const ben = await bensBrowser();
  const { issue } = await ben.issues.get({ ref: "WEB-8" });
  await ben.issues.move({ id: issue.id, version: issue.version, status: "doing" });

  // No reload, no polling: the server's event arrives on the stream the app listens to.
  assert.ok(await column("In progress").findByText("Move the blog to static generation"));
  await settle();
});

test("with the keyboard, the focused card moves with ← and →, and keeps the focus", async () => {
  await openApp(); // still on the Website board
  const card = screen.getByRole("button", { name: "Move WEB-4 to In progress" }).closest("article");
  assert.ok(card instanceof HTMLElement);
  await user.focus(card);

  await user.press("ArrowRight");
  assert.ok(column("In progress").getByText("Add dark mode to the docs"));
  await settle();
  assert.equal(document.activeElement?.getAttribute("aria-label"), "WEB-4: Add dark mode to the docs", "focus followed the card");

  await user.press("ArrowLeft");
  await settle();
  assert.ok(column("To do").getByText("Add dark mode to the docs"));
});

test("a widget that crashes shows a fallback with Retry, and the rest of the page keeps working", async (t) => {
  const consoleError = t.mock.method(console, "error", () => {}); // catchErrors logs what it catches
  await openApp();
  await user.click(screen.getByRole("button", { name: "Break a widget" }));
  assert.ok(screen.getByText("Widget crashed"));
  assert.equal(consoleError.mock.callCount(), 1, "the error is not swallowed silently");
  assert.ok(screen.getByRole("heading", { name: "Website" }), "the page is still there");

  await user.click(within(screen.getByText("Widget crashed")).getByRole("button", { name: "Retry" }));
  assert.ok(screen.queryByText("Widget crashed") === null);
  assert.ok(screen.getByText(/journal entr/));
});
