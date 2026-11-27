// Clean shared file (used by arch-bad as its shared directory): imports "straightedge" and another shared file.
import { schema } from "straightedge";
import { titleRule } from "./rules.ts";
export const taskSchema = schema.object({ title: titleRule });
