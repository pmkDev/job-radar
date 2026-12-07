import type { SourcePlugin } from "@job-radar/core";
import { adzunaPlugin } from "./adzuna/index.js";
import { arbeitnowPlugin } from "./arbeitnow/index.js";
import { ashbyPlugin } from "./ashby/index.js";
import { baPlugin } from "./ba/index.js";
import { greenhousePlugin } from "./greenhouse/index.js";
import { himalayasPlugin } from "./himalayas/index.js";
import { jobicyPlugin } from "./jobicy/index.js";
import { leverPlugin } from "./lever/index.js";
import { personioPlugin } from "./personio/index.js";
import { recruiteePlugin } from "./recruitee/index.js";
import { remotivePlugin } from "./remotive/index.js";
import { smartrecruitersPlugin } from "./smartrecruiters/index.js";
import { workablePlugin } from "./workable/index.js";

/** Every plugin, in the order the resolver asks them. */
export const defaultPlugins: readonly SourcePlugin[] = [ashbyPlugin, arbeitnowPlugin, leverPlugin, greenhousePlugin, smartrecruitersPlugin, personioPlugin, recruiteePlugin, baPlugin, jobicyPlugin, himalayasPlugin, remotivePlugin, adzunaPlugin, workablePlugin];
