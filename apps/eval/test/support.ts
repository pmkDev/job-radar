import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The invented golden dataset of the core's tests. Only a path: the runner reads it like any other dataset. */
export const goldenFolder = fileURLToPath(new URL("../../../packages/core/test/fixtures/golden-dataset/", import.meta.url));

export const goldenFile = (name: string): string => readFileSync(`${goldenFolder}${name}`, "utf8");
