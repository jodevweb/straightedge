// Dirty: depends on gamma without ever using it.
import { defineFeature } from "../../../../../src/index.ts";
import { gamma } from "../gamma/index.ts";
import "./use.ts";
export const beta = defineFeature({ name: "beta", dependsOn: [gamma], exports: {} });
