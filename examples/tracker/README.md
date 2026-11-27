# Tracker

A small team issue tracker, built end to end with Straightedge: a typed API shared by a Node server and a browser
client, live updates across tabs, forms validated on both sides, optimistic updates, and a chaos mode to watch it
all hold up when the network does not.

```sh
npm run tracker:dev     # dev: API on :5190, app on http://localhost:5180 (reload keeps the state)
npm run tracker         # production: builds the client (37 kB gzip, framework included), serves it on :5190
npm run check:tracker   # architecture checker on the client
```
Options: `--port`, `--api-port`, `--reset` (reseeds the database), e.g. `npm run tracker:dev -- --reset`.

## Layout

```
shared/    schemas.ts  the data and its rules, declared once
           api.ts      every endpoint and live event: the contract between server and client
server/    Node: app.ts (createServer + implement), db.ts (node:sqlite), seed.ts, session.ts, chaos.ts, handlers/
client/    main.tsx (assembly only) and features/: ui, navigation, session, projects, board, issue, my-issues,
           search, activity, live, notifications, devbar, pages
```
The client imports `straightedge`, its own features and `shared/`; never the server. The checker enforces it.

## The 5-minute tour

1. **Two people.** `npm run tracker:dev`, open http://localhost:5180 and sign in as Ana. Open a second window
   (private window, so it gets its own cookie) and sign in as Ben.
2. **Live.** Website board: click → on a card. It moves at once, and Ben's window follows. Focus a card and use
   the arrow keys.
3. **Optimistic updates.** Dev bar → *Down*, then move a card: it comes back, and a toast says why. *Flaky*
   (600 ms, 30 % failures) shows the move first, then the rollback when the server says no. Back to *Off*.
4. **Concurrency is a decision.** Open *Journal* in the dev bar, then type fast in the search box: older searches
   show as discarded (the search task is `concurrency: "restart"`). Moves show their optimistic diff, then the
   server's answer.
5. **One validation, two sides.** *New issue* → submit it empty: errors appear in place, focus goes to the first
   one. Pick *Urgent* with no assignee: the shared cross-field rule. The server applies the same rules (below).
6. **Conflicts.** Open the same issue in both windows. Save a change in Ben's, then save in Ana's: Ana's form says
   "Ben Carter changed this issue meanwhile", with a Reload button. No change is ever lost silently.
7. **Error boundaries.** Dev bar → *Break a widget*: it shows a fallback with Retry; the rest of the page works.
8. **State-preserving reload.** Set board filters, then edit any `.tsx` file: the page reloads and the filters
   stay (store state survives; local state does not).
9. **Router.** Back / forward, ctrl+click a search result (a real link), and `/nope` for the 404 page.
10. **Architecture.** `npm run check:tracker`; then import `../board/store.ts` from a file of `features/pages`:
    the checker names the rule (`deep-import`), the file and the fix.
11. **Tests.** `test/tracker/client.test.tsx` and `test/tracker/server.test.ts` read as stories, against the real
    server with an in-memory database.

## The server re-validates everything

```sh
curl -c jar -X POST -H "content-type: application/json" -d '{"memberId":"m-ben"}' http://127.0.0.1:5190/api/auth/signIn

curl -b jar -X POST -H "content-type: application/json" \
  -d '{"projectId":"p-web","title":"Hi","description":"","status":"todo","priority":"low"}' \
  http://127.0.0.1:5190/api/issues/create
# 400 {"message":"Invalid input: title: A title needs at least 3 characters.","errors":{"title":"A title needs at least 3 characters."}}

curl -b jar -X POST -H "content-type: application/json" \
  -d '{"projectId":"p-web","title":"Checkout is down","description":"","status":"todo","priority":"urgent"}' \
  http://127.0.0.1:5190/api/issues/create
# 400 {"message":"Invalid input: assigneeId: An urgent issue needs someone assigned.", ...}

curl -X POST -H "content-type: application/json" -d '{}' http://127.0.0.1:5190/api/projects/list
# 401 {"message":"Sign in first.", ...}
```
Same messages as the forms: they come from the same schema (`shared/schemas.ts`).

Sign-in is a demo: you pick a member, there is no password.
