// auth: signing in and out. The only api usable without a session.
//
//   app.implement(authApi, authHandlers({ db }));

import { reject } from "straightedge/server";
import type { Handlers } from "straightedge/server";
import { authApi } from "../../shared/api.ts";
import type { TrackerDb } from "../db.ts";
import { endSession, startSession } from "../session.ts";
import type { TrackerContext } from "../session.ts";

export function authHandlers({ db }: { readonly db: TrackerDb }): Handlers<typeof authApi, TrackerContext> {
  return {
    members: () => db.members(),

    me: (_input, ctx) => (ctx.member === undefined ? {} : { member: ctx.member }),

    signIn: (input, ctx) => {
      const member = db.member(input.memberId) ?? reject(400, `No member with the id ${input.memberId}.`, { memberId: "Unknown member." });
      startSession(ctx.cookies, member.id);
      return member;
    },

    // No session needed: signing out twice is not an error.
    signOut: (_input, ctx) => {
      endSession(ctx.cookies);
      return { ok: true };
    },
  };
}
