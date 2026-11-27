// Deliberate cycle. TypeScript already detects it ("referenced directly or indirectly in its own initializer"):
// the type is annotated only so that this test file compiles.
import { defineFeature } from "../../../../../src/index.ts";
import type { Feature } from "../../../../../src/index.ts";
import { pong } from "../pong/index.ts";
export const ping: Feature<Record<never, never>> = defineFeature({ name: "ping", dependsOn: [pong], exports: {} });
