// Chaos mode, the demo's secret weapon: makes changes slow and unreliable on purpose, so the client's optimistic
// updates, rollbacks and error toasts can be seen.
//
//   const chaos = createChaos();                    // tests: createChaos({ random: () => 0.1, flakyLatencyMs: 0 })
//   chaos.setMode("flaky");
//   await chaos.beforeChange();                     // first line of every mutation handler; reads never call it
//
// Modes:
//   "off"   nothing happens;
//   "flaky" every change waits 600 ms, then 30% of them fail with 503 "Simulated failure (chaos mode).";
//   "down"  every change fails at once with the same 503.
// One state per server (not per tab): every tab sees the same mode, through the event dev.chaosChanged.

import { reject } from "straightedge/server";

export type ChaosMode = "off" | "flaky" | "down";

export interface ChaosOptions {
  /** Default Math.random. Tests inject a fixed value: below failRate fails. */
  readonly random?: () => number;
  /** Default 600 ms. */
  readonly flakyLatencyMs?: number;
  /** Default 0.3. */
  readonly failRate?: number;
}

export interface Chaos {
  mode(): ChaosMode;
  setMode(mode: ChaosMode): void;
  /** Waits and/or fails according to the mode. Call it before a change touches anything. */
  beforeChange(): Promise<void>;
}

export const CHAOS_FAILURE = "Simulated failure (chaos mode).";

export function createChaos(options: ChaosOptions = {}): Chaos {
  const random = options.random ?? Math.random;
  const latencyMs = options.flakyLatencyMs ?? 600;
  const failRate = options.failRate ?? 0.3;
  let mode: ChaosMode = "off";

  return {
    mode: () => mode,
    setMode: (next) => {
      mode = next;
    },
    async beforeChange() {
      if (mode === "off") return;
      if (mode === "down") reject(503, CHAOS_FAILURE);
      if (latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, latencyMs));
      if (random() < failRate) reject(503, CHAOS_FAILURE);
    },
  };
}
