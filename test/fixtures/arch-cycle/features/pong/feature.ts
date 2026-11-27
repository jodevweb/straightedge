// Deliberate cycle. TypeScript already detects it ("referenced directly or indirectly in its own initializer"):
// the type is annotated only so that this test file compiles.
import { defineFeature } from "../../../../../src/index.ts";
import type { Feature } from "../../../../../src/index.ts";
import { ping } from "../ping/index.ts";
export const pong: Feature<Record<never, never>> = defineFeature({ name: "pong", dependsOn: [ping], exports: {} });
