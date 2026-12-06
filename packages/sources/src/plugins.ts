import type { SourcePlugin } from "@job-radar/core";
import { ashbyPlugin } from "./ashby/index.js";
import { leverPlugin } from "./lever/index.js";

/** Every plugin, in the order the resolver asks them. */
export const defaultPlugins: readonly SourcePlugin[] = [ashbyPlugin, leverPlugin];
