import { defineFeature } from "../../../../../src/index.ts";
import { alphaStore } from "./store.ts";
export const alpha = defineFeature({ name: "alpha", stores: [alphaStore], exports: {} });
