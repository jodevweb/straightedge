// Dirty: undeclared dependency, deep import, and a dependency on the app root.
import { alpha } from "../alpha/index.ts";
import { alphaStore } from "../alpha/store.ts";
import { helper } from "../../helpers.ts";
// Clean: a file of the shared directory (test/fixtures/arch-shared), outside the app.
import { taskSchema } from "../../../arch-shared/api.ts";
void alpha;
void alphaStore;
void helper;
void taskSchema;
