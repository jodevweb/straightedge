// Registers the .tsx hook (tools/tsx-loader.ts) in this Node process.
//
//   node --import ./tools/tsx-register.ts my-script.ts     (npm test does this for the test runner)
//   import "./tsx-register.ts";                            (tools that load app code, e.g. tools/architecture.ts)
//
// Idempotent: registering twice would run each .tsx file through two hooks, so the second call does nothing.

import { register } from "node:module";

const REGISTERED = Symbol.for("straightedge.tsx-loader");
const registry = globalThis as { [REGISTERED]?: true };

if (registry[REGISTERED] !== true) {
  registry[REGISTERED] = true;
  register(new URL("./tsx-loader.ts", import.meta.url));
}
