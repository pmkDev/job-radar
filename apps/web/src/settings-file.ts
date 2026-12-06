import { JobRadarError, parseSourceSettings, sourceSettingsProblem, type SourcePlugin, type SourceSettings } from "@job-radar/core";
import type { RadarSettings } from "./radar-settings.js";

/**
 * The settings file is the CLI's `presets.json`, with the one key the web app has an equivalent for:
 * `sources`, the page limit and maximum age by source id. Which sources are on (the CLI keeps that in
 * `JOB_RADAR_SOURCES`, next to its keys) and the freshness windows (no CLI equivalent) are not exported.
 */
const CLI_PRESET_KEYS_WITHOUT_EQUIVALENT = ["regions", "roles", "searchTerms"];

/** The fields of one source's settings. This allowlist is the only way a field reaches a file, so that nothing else an object may carry (a key, a note) is ever written. */
function pick({ maxPages, maxAgeDays }: SourceSettings): SourceSettings {
  return { ...(maxPages === undefined ? {} : { maxPages }), ...(maxAgeDays === undefined ? {} : { maxAgeDays }) };
}

/** The settings as JSON in the schema of the CLI's `presets.json`: `{ "sources": { <id>: { maxPages?, maxAgeDays? } } }`. Holds no key. */
export function exportSettings({ sourceSettings }: Pick<RadarSettings, "sourceSettings">): string {
  const sources = Object.fromEntries(
    Object.entries(sourceSettings)
      .map(([id, entry]) => [id, pick(entry)] as const)
      .filter(([, entry]) => Object.keys(entry).length > 0),
  );
  return `${JSON.stringify({ sources }, null, 2)}\n`;
}

/** What an import changed: the new settings, how many sources it set and which keys of the file the web app has no equivalent for. */
export interface SettingsImport {
  settings: RadarSettings;
  sources: number;
  ignored: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads the text of a file in the schema of the CLI's `presets.json` and applies its `sources` to `current`:
 * a source in the file replaces that source's settings, the others stay. `regions`, `roles` and `searchTerms`
 * are ignored and reported. Throws `INVALID_CONFIG` for text that is not JSON, an unknown key, an unknown
 * source or a value outside the source's bounds; the settings are then unchanged.
 */
export function importSettings(current: RadarSettings, plugins: readonly SourcePlugin[], text: string): SettingsImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new JobRadarError("INVALID_CONFIG", "The file is not valid JSON");
  }
  if (!isRecord(parsed)) throw new JobRadarError("INVALID_CONFIG", "Expected an object with a sources key, as in the CLI's presets.json");
  const ignored: string[] = [];
  for (const key of Object.keys(parsed)) {
    if (key === "sources") continue;
    if (!CLI_PRESET_KEYS_WITHOUT_EQUIVALENT.includes(key)) throw new JobRadarError("INVALID_CONFIG", `Unknown key "${key}"; the file may hold sources, regions, roles and searchTerms`);
    ignored.push(key);
  }
  const sources = parseSourceSettings(parsed["sources"] ?? {});
  const problem = sourceSettingsProblem(plugins, sources);
  if (problem) throw new JobRadarError("INVALID_CONFIG", problem);
  const picked = Object.fromEntries(Object.entries(sources).map(([id, entry]) => [id, pick(entry)]));
  return { settings: { ...current, sourceSettings: { ...current.sourceSettings, ...picked } }, sources: Object.keys(sources).length, ignored };
}
