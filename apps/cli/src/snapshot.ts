import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  JobRadarError,
  runSources,
  type CacheMode,
  type CacheOptions,
  type CacheStore,
  type RunConfig,
  type SourceConfig,
  type SourcePlugin,
  type SourceStatus,
  type Transport,
} from "@job-radar/core";
import { defaultPlugins, parseCompanyList, starterCompanies, type CompanyEntry } from "@job-radar/sources";
import { invalidConfig as invalid, readLocalJson } from "./local-file.js";
import { readSelection, type Selection } from "./presets.js";

/** Where the CLI keeps its local data (cache, company list, snapshot), relative to the working directory. Ignored by git. */
export const DEFAULT_DATA_DIRECTORY = ".job-radar";

export interface SnapshotIo {
  stdout: (text: string) => void;
  env: Readonly<Record<string, string | undefined>>;
  directory: string;
  /** The sources that can run; defaults to the plugins of `@job-radar/sources`. */
  plugins?: readonly SourcePlugin[];
  transport: Transport;
  /** The cache, used unless the environment turns it off. */
  cache: CacheStore;
  now: () => number;
}

const CACHE_SETTINGS = ["stale", "force", "cached", "off"] as const;
type CacheSetting = (typeof CACHE_SETTINGS)[number];

function isCacheSetting(value: string): value is CacheSetting {
  return (CACHE_SETTINGS as readonly string[]).includes(value);
}

/** `JOB_RADAR_CACHE_MODE`: one of the cache modes, or `off` for no cache at all. Defaults to `stale`. */
function cacheSetting(env: SnapshotIo["env"]): CacheSetting {
  const value = env["JOB_RADAR_CACHE_MODE"]?.trim();
  if (!value) return "stale";
  if (!isCacheSetting(value)) {
    throw invalid(`JOB_RADAR_CACHE_MODE must be one of ${CACHE_SETTINGS.join(", ")}, not ${JSON.stringify(value)}`);
  }
  return value;
}

/** `JOB_RADAR_SOURCES`: comma-separated plugin ids. Without it, every official source runs. */
export function selectedPlugins(env: SnapshotIo["env"], available: readonly SourcePlugin[]): readonly SourcePlugin[] {
  const listed = env["JOB_RADAR_SOURCES"]?.split(",").map((id) => id.trim()).filter(Boolean) ?? [];
  if (listed.length === 0) return available.filter((plugin) => plugin.official);
  const known = available.map(({ id }) => id);
  for (const id of listed) {
    if (!known.includes(id)) throw invalid(`unknown source ${JSON.stringify(id)}; known sources: ${known.join(", ")}`);
  }
  return available.filter(({ id }) => listed.includes(id));
}

/**
 * The user's own companies: the file at `JOB_RADAR_COMPANIES`, or `companies.json` in the data
 * directory. The default file may be absent; a file the user named must exist.
 */
async function localCompanies(io: SnapshotIo): Promise<CompanyEntry[]> {
  const file = await readLocalJson("company list", io.env["JOB_RADAR_COMPANIES"]?.trim(), join(io.directory, "companies.json"));
  if (!file) return [];
  try {
    return parseCompanyList(file.value);
  } catch (error) {
    if (error instanceof JobRadarError) throw invalid(`${file.path}: ${error.message}`);
    throw error;
  }
}

/**
 * `JOB_RADAR_SEARCH_TERMS`: comma-separated search terms for the sources that search. They replace the
 * terms of the role presets and the local presets file. Blank entries are left out.
 */
function searchTerms(env: SnapshotIo["env"]): string[] {
  return env["JOB_RADAR_SEARCH_TERMS"]?.split(",").map((term) => term.trim()).filter(Boolean) ?? [];
}

/** Sources that search only with what the user chose (a rule of this CLI, not of the plugin), and the one broad term they use without a choice. */
const BROAD_SEARCH_TERMS: ReadonlyMap<string, string> = new Map([["ba", "Software"]]);

/** The terms a source searches with: the override, else (for a choice-only source) the chosen or broad terms, else the selection's. */
function termsFor(plugin: SourcePlugin, override: readonly string[], { searchTerms, chosenSearchTerms }: Selection): readonly string[] {
  if (override.length > 0) return override;
  if (plugin.kind !== "aggregator") return [];
  const broad = BROAD_SEARCH_TERMS.get(plugin.id);
  if (broad === undefined) return searchTerms;
  return chosenSearchTerms ?? [broad];
}

/** The credential values the plugin declares, read from their environment variables. Used in request headers only. */
function credentialsOf(plugin: SourcePlugin, env: SnapshotIo["env"]): Record<string, string> {
  const values: Record<string, string> = {};
  for (const { id, envVar } of plugin.credentials) {
    const value = env[envVar]?.trim();
    if (value) values[id] = value;
  }
  return values;
}

/**
 * The starter list plus the local list, each company once, grouped as the runner wants them, with
 * each plugin's terms, settings and credentials. Aggregators ask for the selection's terms (from the
 * role presets and the local presets file) unless `JOB_RADAR_SEARCH_TERMS` names others, which every
 * source gets. The Bundesagentur asks only for what the user chose, or one broad term without a choice.
 */
function runConfig(
  companies: readonly CompanyEntry[],
  plugins: readonly SourcePlugin[],
  env: SnapshotIo["env"],
  selection: Selection,
): Record<string, SourceConfig> {
  const config: Record<string, SourceConfig & { companies?: { slug: string; name?: string }[] }> = {};
  const seen = new Set<string>();
  for (const { system, slug, name } of companies) {
    const key = `${system}\u0000${slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = (config[system] ??= {});
    (entry.companies ??= []).push({ slug, ...(name === undefined ? {} : { name }) });
  }
  const override = searchTerms(env);
  const result: Record<string, SourceConfig> = { ...config };
  for (const plugin of plugins) {
    const credentials = credentialsOf(plugin, env);
    const terms = termsFor(plugin, override, selection);
    const settings = selection.sourceSettings[plugin.id];
    result[plugin.id] = {
      ...result[plugin.id],
      ...(terms.length > 0 ? { searchTerms: [...terms] } : {}),
      ...(settings ? { settings } : {}),
      ...(Object.keys(credentials).length > 0 ? { credentials } : {}),
    };
  }
  return result;
}

/** Writes through a temporary file, so that a failed write never leaves a half snapshot behind. */
async function writeSnapshot(directory: string, content: string): Promise<string> {
  const file = join(directory, "snapshot.json");
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(temporary, content);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw invalid(`Could not write the snapshot to ${file}: ${String(error)}`);
  }
  return file;
}

export function formatAge(ms: number | undefined): string {
  if (ms === undefined) return "-";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Where the pages came from: the origins that occurred, in the order loaded, unchanged, cache, old. */
function formatOrigin({ pages }: SourceStatus): string {
  const used = (["loaded", "unchanged", "cache", "old"] as const).filter((origin) => pages[origin] > 0);
  return used.length > 0 ? used.join("+") : "-";
}

/** "1 too old, 2 outside region, 1 off role, 1 duplicate": what the run left out of a source's jobs. */
function formatFiltered({ filtered }: SourceStatus): string | undefined {
  if (!filtered) return undefined;
  const { age, region, role, duplicates } = filtered;
  const parts = [
    age ? `${age} too old` : undefined,
    region ? `${region} outside region` : undefined,
    role ? `${role} off role` : undefined,
    duplicates ? `${duplicates} ${duplicates === 1 ? "duplicate" : "duplicates"}` : undefined,
  ];
  return parts.filter(Boolean).join(", ");
}

function formatNote(status: SourceStatus): string {
  const [first, ...rest] = status.errors;
  const failure = first ? `${first.target}: ${first.message}${rest.length > 0 ? ` (+${rest.length} more)` : ""}` : undefined;
  return [status.note, failure, formatFiltered(status)].filter(Boolean).join("; ");
}

/** Names the terms of a choice-only source in its note, so the user sees what it searched for. */
function withSearchTerms(status: SourceStatus, config: Record<string, SourceConfig>): SourceStatus {
  const terms = BROAD_SEARCH_TERMS.has(status.source) ? config[status.source]?.searchTerms : undefined;
  if (!terms || terms.length === 0 || status.state === "skipped") return status;
  return { ...status, note: [`search: ${terms.join(", ")}`, status.note].filter(Boolean).join("; ") };
}

/** One line per source: source, jobs, origin, age, bytes and a note on what was skipped or failed. */
export function formatStatusTable(sources: readonly SourceStatus[]): string {
  const rows = [
    ["Source", "Jobs", "Origin", "Age", "Bytes", "Note"],
    ...sources.map((status) => [
      status.label,
      String(status.jobs),
      formatOrigin(status),
      formatAge(status.cacheAgeMs),
      formatBytes(status.bytes),
      formatNote(status),
    ]),
  ];
  const widths = rows[0]?.map((_cell, column) => Math.max(...rows.map((row) => row[column]?.length ?? 0))) ?? [];
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ").trimEnd()).join("\n");
}

/** "Hint: no key for A, B; run `job-radar setup` to add it.": one line for the sources skipped because a required key is not set, or undefined. */
function missingKeyHint(sources: readonly SourceStatus[], plugins: readonly SourcePlugin[], env: SnapshotIo["env"]): string | undefined {
  const missing = plugins.filter(
    (plugin) =>
      sources.some(({ source, state }) => source === plugin.id && state === "skipped") &&
      plugin.credentials.some(({ required, envVar }) => required && !env[envVar]?.trim()),
  );
  return missing.length === 0 ? undefined : `Hint: no key for ${missing.map(({ label }) => label).join(", ")}; run \`job-radar setup\` to add it.`;
}

/** Runs every selected source for the starter and local companies and writes `snapshot.json` into the data directory. */
export async function runSnapshot(io: SnapshotIo): Promise<number> {
  const setting = cacheSetting(io.env);
  const available = io.plugins ?? defaultPlugins;
  const plugins = selectedPlugins(io.env, available);
  const selection = await readSelection(io.env, io.directory, available);
  const companies = [...starterCompanies, ...(await localCompanies(io))];
  const cache: CacheOptions | undefined =
    setting === "off" ? undefined : { store: io.cache, mode: setting satisfies CacheMode, now: io.now };

  const config = runConfig(companies, plugins, io.env, selection);
  const selected = new Set(plugins.map(({ id }) => id));
  const requested = Object.entries(config).reduce((sum, [system, { companies: list = [] }]) => (selected.has(system) ? sum + list.length : sum), 0);

  const result = await runSources(plugins, config, io.transport, {
    roles: selection.roles,
    now: io.now,
    ...(selection.region ? { region: selection.region } : {}),
    ...(cache ? { cache } : {}),
  });
  const hint = missingKeyHint(result.sources, plugins, io.env);
  const table = [formatStatusTable(result.sources.map((status) => withSearchTerms(status, config))), ...(hint ? [hint] : [])].join("\n");

  // A run that loaded nothing must not replace the last good snapshot with an empty one.
  if (!result.sources.some(({ state }) => state === "ok" || state === "partial")) {
    io.stdout(`${table}\n\nNo source loaded; the snapshot was not changed.\n`);
    return 1;
  }
  const file = await writeSnapshot(io.directory, JSON.stringify({ fetchedAt: new Date(io.now()).toISOString(), ...result }));
  io.stdout(`${table}\n\n${result.jobs.length} jobs from ${requested} companies -> ${file}\n`);
  return result.sources.some(({ state }) => state === "error") ? 1 : 0;
}
