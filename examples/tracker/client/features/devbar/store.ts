// The demo controls: chaos mode (the server's, shared by every tab) and the widget that crashes on demand.

import { connect, defineStore } from "straightedge";
import { devApi } from "../../../shared/api.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";

const dev = connect(devApi);

/** "flaky": every change waits 600 ms and 30% fail; "down": every change fails. Reads always work. */
export type ChaosMode = "off" | "flaky" | "down";

interface DevState {
  chaos: ChaosMode;
  /** True after "Break a widget": the widget throws while rendering, until Retry repairs it. */
  widgetBroken: boolean;
}

const initialState: DevState = { chaos: "off", widgetBroken: false };

export const devStore = defineStore({
  name: "dev",
  calls: { notifyFailure: notifications.exports.notifyFailure, endSessionIf401: session.exports.endSessionIf401 },
  state: initialState,

  actions: ({ state }) => ({
    /** Live: the server's mode, as another tab (or this one) set it. Also sent by each connection check. */
    chaosChanged(mode: ChaosMode) {
      if (state.chaos.get() !== mode) state.chaos.set(mode);
    },
    breakWidget() {
      state.widgetBroken.set(true);
    },
    repairWidget() {
      state.widgetBroken.set(false);
    },
  }),

  tasks: ({ task }) => ({
    // The last click wins: an older request still on its way is cancelled.
    setChaos: task({
      concurrency: "restart",
      onStart: ({ state }, input: { readonly mode: ChaosMode; readonly previous: ChaosMode }) => {
        state.chaos.set(input.mode); // optimistic: the button is pressed at once
      },
      run: ({ signal }, input) => dev.setChaos({ mode: input.mode }, { signal }),
      onSuccess: ({ state }, { mode }) => {
        state.chaos.set(mode);
      },
      onError: ({ state, call }, error, input) => {
        state.chaos.set(input.previous);
        call.endSessionIf401(error);
        call.notifyFailure({ what: "change the chaos mode", error });
      },
    }),
  }),
});
