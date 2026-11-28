import type { SourcePlugin } from "../core/plugin.js";
import { ashbyPlugin } from "./ashby/index.js";

/** Plugins in the order the resolver asks them. */
export const defaultPlugins: readonly SourcePlugin[] = [ashbyPlugin];
