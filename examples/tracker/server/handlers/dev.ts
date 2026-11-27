// dev: the demo controls (chaos mode). Changing the mode tells every open tab.
//
//   app.implement(devApi, devHandlers({ chaos }));

import type { Handlers } from "straightedge/server";
import { devApi } from "../../shared/api.ts";
import type { Chaos } from "../chaos.ts";
import { requireMember } from "../session.ts";
import type { TrackerContext } from "../session.ts";

export function devHandlers({ chaos }: { readonly chaos: Chaos }): Handlers<typeof devApi, TrackerContext> {
  return {
    chaos: (_input, ctx) => {
      requireMember(ctx);
      return { mode: chaos.mode() };
    },

    // Not subject to chaos itself: "down" must stay reversible.
    setChaos: (input, ctx) => {
      requireMember(ctx);
      chaos.setMode(input.mode);
      ctx.publish(devApi, "chaosChanged", { mode: input.mode });
      return { mode: input.mode };
    },
  };
}
