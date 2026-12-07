import { DEFAULT_FRESHNESS_MS, isChoiceOnlySource, parseSourceSettings, ROLE_PRESETS, searchTermsOf, type SourcePlugin, type SourceSettings } from "@job-radar/core";
import { reaches, type LoadRadarOptions, type Reach } from "./radar.js";
import type { KeyValueStore } from "./view-settings.js";

/** What the user set up besides the filters and the company list. Holds no API key; keys have their own store. */
export interface RadarSettings {
  /** The ids of the sources the user switched on; undefined while the user chose nothing, which means the official ones. */
  sources?: string[];
  /** Page limit and maximum age by source id, in the schema of the `sources` key of the CLI's `presets.json`. */
  sourceSettings: Record<string, SourceSettings>;
  /** The freshness window by source id, in whole hours: within it a refresh sends no request. */
  freshnessHours: Record<string, number>;
  /** Whether the setup assistant ran or was dismissed, so that it appears on the first start only. */
  setupDone: boolean;
}

export const DEFAULT_RADAR_SETTINGS: RadarSettings = { sourceSettings: {}, freshnessHours: {}, setupDone: false };

export const SETTINGS_STORAGE_KEY = "job-radar.web.settings";

/** The largest freshness window the settings offer: one week. */
export const MAX_FRESHNESS_HOURS = 168;

const HOUR_MS = 3_600_000;

/**
 * Freshness windows in hours of sources that ask for fewer requests than the default of their kind (2 hours for an
 * aggregator): Remotive asks for no more than four requests a day. The user's own window replaces these.
 */
const SOURCE_FRESHNESS_HOURS: Readonly<Record<string, number>> = { remotive: 6 };

/** The freshness window of a source in milliseconds when the user set none. */
export function defaultFreshnessMs(plugin: SourcePlugin): number {
  const hours = SOURCE_FRESHNESS_HOURS[plugin.id];
  return hours === undefined ? DEFAULT_FRESHNESS_MS[plugin.kind] : hours * HOUR_MS;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function freshnessFrom(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isInteger(entry[1]) && entry[1] >= 0 && entry[1] <= MAX_FRESHNESS_HOURS),
  );
}

function sourceSettingsFrom(value: unknown): Record<string, SourceSettings> {
  try {
    return parseSourceSettings(value ?? {});
  } catch {
    return {};
  }
}

/** The saved settings; the defaults for anything missing, unreadable or invalid. Never throws. */
export function loadRadarSettings(storage: KeyValueStore | undefined): RadarSettings {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage?.getItem(SETTINGS_STORAGE_KEY) ?? "null");
  } catch {
    return DEFAULT_RADAR_SETTINGS;
  }
  if (!isRecord(parsed)) return DEFAULT_RADAR_SETTINGS;
  const { sources } = parsed;
  return {
    ...(Array.isArray(sources) ? { sources: sources.filter((id): id is string => typeof id === "string") } : {}),
    sourceSettings: sourceSettingsFrom(parsed["sourceSettings"]),
    freshnessHours: freshnessFrom(parsed["freshnessHours"]),
    setupDone: parsed["setupDone"] === true,
  };
}

/** Saves the settings; a missing or failing storage only means they are not kept. Returns whether they were saved. */
export function saveRadarSettings(storage: KeyValueStore | undefined, settings: RadarSettings): boolean {
  try {
    if (!storage) return false;
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** Whether the source runs: the user's choice, else the official sources. */
export function isEnabled(settings: RadarSettings, plugin: SourcePlugin): boolean {
  return settings.sources ? settings.sources.includes(plugin.id) : plugin.official;
}

/** What the radar needs to run, as the app passes it to the loader. `keys` holds secrets: never show, log, export or cache it. */
export interface RunSettings {
  enabled: readonly string[];
  sourceSettings: Readonly<Record<string, SourceSettings>>;
  /** Freshness windows in milliseconds by source id; only the ones the user changed. */
  freshnessMs: Readonly<Record<string, number>>;
  /** API keys by the name of their environment variable, as the CLI names them. */
  keys: Readonly<Record<string, string>>;
  /** The ids of the roles the user chose in the filters, for the sources that search by role; empty when no enabled source needs them. */
  roles: readonly string[];
}

/** The run settings for the user's settings, keys and chosen roles, for a transport of the given reach. */
export function runSettingsOf(
  plugins: readonly SourcePlugin[],
  settings: RadarSettings,
  keys: Readonly<Record<string, string>>,
  roles: readonly string[],
  reach: Reach = "browser",
): RunSettings {
  const enabled = plugins.filter((plugin) => isEnabled(settings, plugin));
  // Roles only matter to a source that searches by them and that the transport can call; leaving them out of the
  // run settings otherwise keeps a change of the role filter from reloading the radar.
  const searchesByRole = enabled.some((plugin) => isChoiceOnlySource(plugin.id) && reaches(plugin, reach));
  return {
    enabled: enabled.map(({ id }) => id),
    sourceSettings: settings.sourceSettings,
    freshnessMs: {
      ...Object.fromEntries(plugins.filter((plugin) => plugin.id in SOURCE_FRESHNESS_HOURS).map((plugin) => [plugin.id, defaultFreshnessMs(plugin)])),
      ...Object.fromEntries(Object.entries(settings.freshnessHours).map(([id, hours]) => [id, hours * HOUR_MS])),
    },
    keys,
    roles: searchesByRole ? roles : [],
  };
}

/** The credential values of every source by source id and credential id, read from the keys by variable name. */
function credentialsOf(plugins: readonly SourcePlugin[], keys: Readonly<Record<string, string>>): Record<string, Record<string, string>> {
  const result: [string, Record<string, string>][] = [];
  for (const plugin of plugins) {
    const values = plugin.credentials.flatMap(({ id, envVar }) => {
      const value = keys[envVar]?.trim();
      return value ? [[id, value] as const] : [];
    });
    if (values.length > 0) result.push([plugin.id, Object.fromEntries(values)]);
  }
  return Object.fromEntries(result);
}

/** The loader options for run settings: which sources run, their settings and credentials, and what aggregators search for. */
export function radarOptionsOf(plugins: readonly SourcePlugin[], run: RunSettings): Pick<LoadRadarOptions, "enabled" | "settings" | "credentials" | "searchSelection"> {
  const chosen = ROLE_PRESETS.filter(({ id }) => run.roles.includes(id));
  return {
    enabled: (plugin) => run.enabled.includes(plugin.id),
    settings: run.sourceSettings,
    credentials: credentialsOf(plugins, run.keys),
    // Aggregators other than the Bundesagentur keep asking without terms, as before; the core decides for the rest.
    searchSelection: { searchTerms: [], ...(chosen.length > 0 ? { chosenSearchTerms: searchTermsOf(chosen) } : {}) },
  };
}
