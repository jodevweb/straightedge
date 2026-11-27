// Dirty: code outside any feature, which also imports a file outside the app.
import type { Rule } from "../../../tools/architecture.ts";
export const helper = (rule: Rule): string => rule;
