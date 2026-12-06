import type { SourcePlugin } from "@job-radar/core";
import { arbeitnowPlugin } from "./arbeitnow/index.js";
import { ashbyPlugin } from "./ashby/index.js";
import { jobicyPlugin } from "./jobicy/index.js";
import { leverPlugin } from "./lever/index.js";

/** Every plugin, in the order the resolver asks them. */
export const defaultPlugins: readonly SourcePlugin[] = [ashbyPlugin, arbeitnowPlugin, leverPlugin, jobicyPlugin];
