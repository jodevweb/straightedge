// Dirty, and invisible to a regular-expression reader:
import { component as c, el } from "../../../../../src/index.ts";

// A fake import in a comment does not count: import { x } from "../beta/use.ts";

// Renamed, and name is not the first property: missing from the inventory.
export const Hidden = c({ view: () => el("p"), name: "Hidden" });

// Copied into a variable: what make creates would escape the inventory.
const make = c;
export const Made = make({ name: "Made", view: () => el("p") });

// Computed path: what is imported cannot be checked.
export const load = (path: string): Promise<unknown> => import(path);
