// Dirty: a shared file runs in the browser too, it cannot import Node modules.
import { readFile } from "node:fs/promises";
export const read = readFile;
