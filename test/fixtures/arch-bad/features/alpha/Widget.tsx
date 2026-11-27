// Dirty: goes through an internal framework file, and missing from the inventory.
// Written in JSX with the package import: .tsx files and "straightedge" factories are read like the others.
import { component } from "straightedge";
import { READ } from "../../../../../src/store.ts";
void READ;
export const Widget = component({ name: "Widget", view: () => <div /> });
