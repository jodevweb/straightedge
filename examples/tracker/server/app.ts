// The Tracker server, assembled: database, session, chaos, and the four apis. main.ts runs it; tests create one
// per test on a fresh in-memory database.
//
//   const tracker = createTrackerServer({ dbPath: ":memory:", log: false });
//   const { url } = await tracker.listen({ port: 0 });     // the apis are under `${url}/api`
//   await tracker.close();                                 // stops the server, then closes the database
//
// A new or reset database is seeded (seed.ts). Holds no logic of its own: see handlers/ for what each call does.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { createServer } from "straightedge/server";
import type { App, ListenOptions, Logger } from "straightedge/server";
import { authApi, devApi, issuesApi, projectsApi } from "../shared/api.ts";
import { createChaos } from "./chaos.ts";
import type { Chaos, ChaosOptions } from "./chaos.ts";
import { openDatabase } from "./db.ts";
import type { TrackerDb } from "./db.ts";
import { authHandlers } from "./handlers/auth.ts";
import { devHandlers } from "./handlers/dev.ts";
import { issuesHandlers } from "./handlers/issues.ts";
import { projectsHandlers } from "./handlers/projects.ts";
import { seed } from "./seed.ts";
import { sessionMember } from "./session.ts";
import type { TrackerContext } from "./session.ts";

/** Only for local development: anyone who reads it can forge sessions. main.ts says so when it is used. */
export const DEV_SECRET = "tracker-dev-secret-do-not-use-in-production";

export interface TrackerServerOptions {
  /** A SQLite file (its folder is created), or ":memory:" (tests). */
  readonly dbPath: string;
  /** The built client (dist-app/tracker), served as a single-page app. Without it, only the apis are served. */
  readonly staticDir?: string;
  /** Same as createServer({ log }): false silences the call lines. */
  readonly log?: boolean | Logger;
  /** Drops and reseeds the database. */
  readonly reset?: boolean;
  /** Signs the session cookie (at least 32 characters). Default DEV_SECRET. */
  readonly secret?: string;
  /** Tests: fixed randomness and no waiting for "flaky". */
  readonly chaos?: ChaosOptions;
  /** Default 150 ms. */
  readonly searchDelayMs?: number;
}

export interface TrackerServer {
  readonly app: App<TrackerContext>;
  readonly db: TrackerDb;
  readonly chaos: Chaos;
  listen(options?: ListenOptions): Promise<{ readonly url: string; readonly port: number }>;
  close(): Promise<void>;
}

export function createTrackerServer(options: TrackerServerOptions): TrackerServer {
  if (options.dbPath !== ":memory:") mkdirSync(path.dirname(path.resolve(options.dbPath)), { recursive: true });
  const db = openDatabase(options.dbPath, { reset: options.reset === true });
  if (db.isEmpty()) seed(db);
  const chaos = createChaos(options.chaos);

  const app = createServer<TrackerContext>({
    secret: options.secret ?? DEV_SECRET,
    context: (_request, { cookies }) => ({ member: sessionMember(db, cookies) }),
    // Live events carry issues and comments: members only.
    authorizeStream: (_request, { cookies }) => sessionMember(db, cookies) !== undefined,
    ...(options.log === undefined ? {} : { log: options.log }),
    ...(options.staticDir === undefined ? {} : { static: { dir: options.staticDir, spa: true } }),
  });
  app.implement(authApi, authHandlers({ db }));
  app.implement(projectsApi, projectsHandlers({ db }));
  app.implement(issuesApi, issuesHandlers({ db, chaos, searchDelayMs: options.searchDelayMs ?? 150 }));
  app.implement(devApi, devHandlers({ chaos }));

  return {
    app,
    db,
    chaos,
    listen: (listenOptions) => app.listen(listenOptions),
    async close() {
      await app.close();
      db.close();
    },
  };
}
