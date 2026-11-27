// Dirty: the assembly reaches into a feature's internal file.
import { alphaStore } from "./features/alpha/store.ts";
void alphaStore;

// Dirty: a component created in the assembly, outside any feature.
import { component, el } from "../../../src/index.ts";
export const Inline = component({ name: "Inline", view: () => el("p") });
