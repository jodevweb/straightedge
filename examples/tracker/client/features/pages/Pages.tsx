import { catchErrors, component, match } from "straightedge";
import type { Child } from "straightedge";
import { activity } from "../activity/index.ts";
import { board } from "../board/index.ts";
import { devbar } from "../devbar/index.ts";
import { issue } from "../issue/index.ts";
import { live } from "../live/index.ts";
import { myIssues } from "../my-issues/index.ts";
import { navigation } from "../navigation/index.ts";
import { notifications } from "../notifications/index.ts";
import { projects } from "../projects/index.ts";
import { search } from "../search/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { styles } from "./styles.ts";

const { Link } = navigation.exports;
const { Card, EmptyState, ErrorPanel, PageHeader } = ui.exports;
const { SessionGate, SessionMenu } = session.exports;
const { ProjectCards, ProjectLinks } = projects.exports;
const { MyIssueList, MyIssuesPage } = myIssues.exports;
const { ActivityFeed } = activity.exports;
const { BoardPage } = board.exports;
const { IssuePage } = issue.exports;
const { SearchBox } = search.exports;
const { DevBar } = devbar.exports;
const { LiveConnection } = live.exports;
const { ToastList } = notifications.exports;

/** A page that throws shows an error panel with Retry instead of a blank screen; the header stays usable. */
function guarded(render: () => Child): Child {
  return catchErrors(render, (error, retry) => <ErrorPanel title="This page crashed." error={error} retry={retry} />);
}

/** "/": where things stand, what is mine, what just happened. */
export const OverviewPage = component({
  name: "OverviewPage",
  reads: { me: session.exports.me },
  view: ({ read }) => (
    <div>
      <PageHeader title="Overview" subtitle={() => `Welcome back, ${read.me.get()?.name.split(" ")[0] ?? ""}.`} />
      <ProjectCards />
      <div class={styles.overviewGrid}>
        <Card
          title="Assigned to me"
          actions={
            <Link to={{ name: "mine" }} class={styles.seeAll}>
              See all
            </Link>
          }
        >
          <MyIssueList limit={6} />
        </Card>
        <Card title="Activity">
          <ActivityFeed />
        </Card>
      </div>
    </div>
  ),
});

export const NotFoundPage = component({
  name: "NotFoundPage",
  view: (_context, { path }: { path: string }) => (
    <EmptyState title="Page not found.">
      Nothing lives at {path}. <Link to={{ name: "overview" }}>Back to the overview</Link>
    </EmptyState>
  ),
});

/** The signed-in app: header, the page for the URL, the dev bar. */
export const AppShell = component({
  name: "AppShell",
  reads: { route: navigation.exports.route },
  view: ({ read }) => (
    <div class={styles.app}>
      <header class={styles.header}>
        <Link to={{ name: "overview" }} class={styles.brand}>
          <span class={styles.mark} aria-hidden="true">
            ◆
          </span>
          Tracker
        </Link>
        <nav class={styles.nav} aria-label="Main">
          <Link to={{ name: "overview" }} class={styles.navLink}>
            Overview
          </Link>
          <Link to={{ name: "mine" }} class={styles.navLink}>
            My issues
          </Link>
          <span class={styles.divider} aria-hidden="true" />
          <ProjectLinks />
        </nav>
        <SearchBox />
        <SessionMenu />
      </header>
      <main class={styles.main}>
        {match(() => read.route.get(), "name", {
          overview: () => guarded(() => <OverviewPage />),
          board: (route) => guarded(() => <BoardPage projectKey={route.params.key} />),
          issue: (route) => guarded(() => <IssuePage issueRef={route.params.ref} />),
          mine: () => guarded(() => <MyIssuesPage />),
          notFound: (route) => <NotFoundPage path={route.params.path} />,
        })}
      </main>
      <DevBar status={<LiveConnection />} />
    </div>
  ),
});

/** The whole page: the sign-in gate around the app, and the toasts above everything. */
export const Pages = component({
  name: "Pages",
  view: () => (
    <>
      <SessionGate app={() => <AppShell />} />
      <ToastList />
    </>
  ),
});
