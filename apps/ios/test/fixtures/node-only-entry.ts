// An entry point that reaches a Node-only module, as a core change could; the iOS bundle build must refuse it.
import { readFileSync } from "node:fs";

export const read = readFileSync;
