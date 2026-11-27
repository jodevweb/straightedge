// Sessions: a signed, httpOnly cookie holding the member id. Demo sign-in: pick a member, no password.
//
//   createServer({ secret, context: (request, { cookies }) => ({ member: sessionMember(db, cookies) }) });
//   startSession(ctx.cookies, member.id);          // auth.signIn
//   endSession(ctx.cookies);                       // auth.signOut
//   const me = requireMember(ctx);                 // first line of every handler outside auth: 401 otherwise
//
// The cookie is signed with the server secret: a changed value reads back as "no session".

import { reject } from "straightedge/server";
import type { Cookies } from "straightedge/server";
import type { Member } from "../shared/schemas.ts";
import type { TrackerDb } from "./db.ts";

/** What every handler receives in ctx, besides the framework's tools. */
export interface TrackerContext {
  /** The signed-in member, undefined without a (valid) session. */
  readonly member: Member | undefined;
}

const COOKIE = "tracker_session";
const THIRTY_DAYS_IN_SECONDS = 30 * 24 * 60 * 60;

/** The member of the session cookie; undefined if there is none, it was tampered with, or the member is gone. */
export function sessionMember(db: TrackerDb, cookies: Cookies): Member | undefined {
  const memberId = cookies.get(COOKIE, { signed: true });
  return memberId === undefined ? undefined : db.member(memberId);
}

export function startSession(cookies: Cookies, memberId: string): void {
  cookies.set(COOKIE, memberId, { signed: true, httpOnly: true, maxAge: THIRTY_DAYS_IN_SECONDS });
}

export function endSession(cookies: Cookies): void {
  cookies.delete(COOKIE);
}

/** The signed-in member, or a 401 the client answers by showing the sign-in page. */
export function requireMember(ctx: TrackerContext): Member {
  if (ctx.member === undefined) reject(401, "Sign in first.");
  return ctx.member;
}
