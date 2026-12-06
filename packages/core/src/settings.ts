import { JobRadarError } from "./errors.js";
import type { SourcePlugin, SourceSettings } from "./plugin.js";

type SettingName = keyof SourceSettings;

/** The smallest value of each setting. */
const MINIMUM: Readonly<Record<SettingName, number>> = { maxPages: 1, maxAgeDays: 0 };
const SETTING_NAMES = Object.keys(MINIMUM) as SettingName[];

function isSettingName(name: string): name is SettingName {
  return (SETTING_NAMES as string[]).includes(name);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Why `value` is no valid `name`, or undefined when it is one; `max` is the source's bound. */
function problem(name: SettingName, value: unknown, max?: number): string | undefined {
  const minimum = MINIMUM[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    return `${name} must be a whole number of at least ${minimum}, got ${JSON.stringify(value) ?? String(value)}`;
  }
  if (max !== undefined && value > max) return `${name} must be at most ${max}, got ${value}`;
  return undefined;
}

/**
 * Per-source settings by plugin id from untrusted JSON, for example the user's local configuration.
 * Checks the shape and the lower bounds; the runner checks each source's upper bounds.
 */
export function parseSourceSettings(input: unknown): Record<string, SourceSettings> {
  const invalid = (detail: string) => new JobRadarError("INVALID_CONFIG", `Invalid source settings: ${detail}`);
  if (!isRecord(input)) throw invalid("expected an object with one entry per source id");
  const result: [string, SourceSettings][] = [];
  for (const [source, entry] of Object.entries(input)) {
    if (!isRecord(entry)) throw invalid(`"${source}" is not an object`);
    const settings: SourceSettings = {};
    for (const [name, value] of Object.entries(entry)) {
      if (!isSettingName(name)) throw invalid(`"${source}" has the unknown setting "${name}"; known settings: ${SETTING_NAMES.join(", ")}`);
      const reason = problem(name, value);
      if (reason) throw invalid(`"${source}": ${reason}`);
      settings[name] = value as number;
    }
    result.push([source, settings]);
  }
  // Built from entries, so that an id such as "__proto__" stays an own key and never sets a prototype.
  return Object.fromEntries(result);
}

/** The settings a source runs with. */
export interface ResolvedSettings {
  maxPages: number;
  maxAgeDays?: number;
}

/**
 * The configured settings checked against the plugin's bounds, with the plugin's defaults for the
 * ones left out. The page limit never exceeds `runMaxPages`. Throws `INVALID_CONFIG`.
 */
export function resolveSettings(plugin: SourcePlugin, configured: SourceSettings | undefined, runMaxPages: number): ResolvedSettings {
  const value = (name: SettingName): number | undefined => {
    const given = configured?.[name];
    const limit = plugin.settings?.[name];
    if (given === undefined) return limit?.default;
    const reason = problem(name, given, limit?.max);
    if (reason) throw new JobRadarError("INVALID_CONFIG", `${plugin.label}: ${reason}`);
    return given;
  };
  const maxPages = Math.min(value("maxPages") ?? runMaxPages, runMaxPages);
  const maxAgeDays = value("maxAgeDays");
  return { maxPages, ...(maxAgeDays === undefined ? {} : { maxAgeDays }) };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The earliest `YYYY-MM-DD` publication date a job may have to be within `maxAgeDays` of `now` (UTC). */
export function earliestDate(now: number, maxAgeDays: number): string {
  return new Date(now - maxAgeDays * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Why `settings` do not fit `plugins`, or undefined when they do: a source no plugin has, or a value above the
 * plugin's bound. Complements `parseSourceSettings`, which checks only the shape and the lower bounds.
 */
export function sourceSettingsProblem(plugins: readonly SourcePlugin[], settings: Readonly<Record<string, SourceSettings>>): string | undefined {
  for (const [id, entry] of Object.entries(settings)) {
    const plugin = plugins.find((candidate) => candidate.id === id);
    if (!plugin) return `unknown source "${id}" in sources; known sources: ${plugins.map((known) => known.id).join(", ")}`;
    for (const [name, value] of Object.entries(entry)) {
      const max = plugin.settings?.[name as SettingName]?.max;
      if (max !== undefined && value > max) return `sources.${id}: ${name} must be at most ${max}, got ${value}`;
    }
  }
  return undefined;
}
