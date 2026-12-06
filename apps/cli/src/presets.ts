import { join } from "node:path";
import {
  JobRadarError,
  parseRegionDefinitions,
  parseRolePresets,
  parseSourceSettings,
  REGIONS,
  ROLE_PRESETS,
  searchTermsOf,
  type RegionDefinition,
  type RolePreset,
  type SourcePlugin,
  type SourceSettings,
} from "@job-radar/core";
import { invalidConfig, readLocalJson } from "./local-file.js";

/** What the user adds to the generic presets in the local presets file. */
interface LocalPresets {
  regions: RegionDefinition[];
  roles: RolePreset[];
  searchTerms: string[];
  sources: Record<string, SourceSettings>;
}

/** What a run filters by and asks aggregators for. */
export interface Selection {
  region?: RegionDefinition;
  /** The role filter for aggregators, or `false` for none. */
  roles: readonly RolePreset[] | false;
  searchTerms: string[];
  /**
   * The search terms of what the user chose: the roles in `JOB_RADAR_ROLES`, the roles and search
   * terms of the presets file. Absent when the user chose nothing.
   */
  chosenSearchTerms?: string[];
  /** Settings by source id, from the presets file. */
  sourceSettings: Record<string, SourceSettings>;
}

type Env = Readonly<Record<string, string | undefined>>;

const LOCAL_KEYS = new Set(["regions", "roles", "searchTerms", "sources"]);

/** Wraps an error from a parser with the file it came from. */
function inFile<T>(path: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof JobRadarError) throw invalidConfig(`${path}: ${error.message}`);
    throw error;
  }
}

/**
 * The user's own regions, role presets, search terms and per-source settings: the file at
 * `JOB_RADAR_PRESETS`, or `presets.json` in the data directory. The default file may be absent.
 * The settings may name the sources in `plugins` and stay within their bounds.
 */
async function localPresets(env: Env, directory: string, plugins: readonly SourcePlugin[]): Promise<LocalPresets> {
  const file = await readLocalJson("presets file", env["JOB_RADAR_PRESETS"]?.trim(), join(directory, "presets.json"));
  if (!file) return { regions: [], roles: [], searchTerms: [], sources: {} };
  const { path, value } = file;
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalidConfig(`${path}: expected an object with regions, roles, searchTerms and sources`);
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!LOCAL_KEYS.has(key)) throw invalidConfig(`${path}: unknown key "${key}"`);
  const terms = record["searchTerms"];
  if (terms !== undefined && (!Array.isArray(terms) || terms.some((term) => typeof term !== "string" || term.trim() === ""))) {
    throw invalidConfig(`${path}: searchTerms must be a list of non-empty strings`);
  }
  const sources = inFile(path, () => parseSourceSettings(record["sources"] ?? {}));
  for (const [id, settings] of Object.entries(sources)) {
    const plugin = plugins.find((candidate) => candidate.id === id);
    if (!plugin) throw invalidConfig(`${path}: unknown source "${id}" in sources; known sources: ${plugins.map((known) => known.id).join(", ")}`);
    for (const [name, value] of Object.entries(settings)) {
      const max = plugin.settings?.[name as keyof SourceSettings]?.max;
      if (max !== undefined && value > max) throw invalidConfig(`${path}: sources.${id}: ${name} must be at most ${max}, got ${value}`);
    }
  }
  return {
    regions: inFile(path, () => parseRegionDefinitions(record["regions"] ?? [])),
    roles: inFile(path, () => parseRolePresets(record["roles"] ?? [])),
    searchTerms: ((terms ?? []) as string[]).map((term) => term.trim()),
    sources,
  };
}

/** The generic entries followed by the user's; a user's entry with the same id replaces the generic one. */
function merged<T extends { id: string }>(generic: readonly T[], local: readonly T[]): T[] {
  const replaced = new Set(local.map(({ id }) => id));
  return [...generic.filter(({ id }) => !replaced.has(id)), ...local];
}

/** `JOB_RADAR_REGION`: the id of a region. Without it, no region filter applies. */
function selectedRegion(env: Env, regions: readonly RegionDefinition[]): RegionDefinition | undefined {
  const id = env["JOB_RADAR_REGION"]?.trim();
  if (!id) return undefined;
  const region = regions.find((candidate) => candidate.id === id);
  if (!region) throw invalidConfig(`unknown region ${JSON.stringify(id)}; known regions: ${regions.map((candidate) => candidate.id).join(", ")}`);
  return region;
}

/** `JOB_RADAR_ROLES`: comma-separated preset ids. Without it, every preset applies. */
function listedRoleIds(env: Env): string[] {
  return env["JOB_RADAR_ROLES"]?.split(",").map((id) => id.trim()).filter(Boolean) ?? [];
}

function selectedRoles(env: Env, presets: readonly RolePreset[]): readonly RolePreset[] {
  const listed = listedRoleIds(env);
  if (listed.length === 0) return presets;
  for (const id of listed) {
    if (!presets.some((preset) => preset.id === id)) {
      throw invalidConfig(`unknown role preset ${JSON.stringify(id)}; known presets: ${presets.map((preset) => preset.id).join(", ")}`);
    }
  }
  return presets.filter(({ id }) => listed.includes(id));
}

function hasRoleChoice(env: Env): boolean {
  return listedRoleIds(env).length > 0;
}

/** `JOB_RADAR_ROLE_FILTER`: `on` (default) or `off`. */
function roleFilterOn(env: Env): boolean {
  const value = env["JOB_RADAR_ROLE_FILTER"]?.trim().toLowerCase();
  if (!value || value === "on") return true;
  if (value === "off") return false;
  throw invalidConfig(`JOB_RADAR_ROLE_FILTER must be on or off, not ${JSON.stringify(env["JOB_RADAR_ROLE_FILTER"])}`);
}

/**
 * The region, role filter, search terms and per-source settings of a run, from the environment and
 * the local presets file. `plugins` are the sources the CLI has.
 */
export async function readSelection(env: Env, directory: string, plugins: readonly SourcePlugin[]): Promise<Selection> {
  const local = await localPresets(env, directory, plugins);
  const roles = selectedRoles(env, merged(ROLE_PRESETS, local.roles));
  const region = selectedRegion(env, merged(REGIONS, local.regions));
  const chosenRoles = hasRoleChoice(env) ? roles : local.roles;
  const chosen = hasRoleChoice(env) || local.roles.length > 0 || local.searchTerms.length > 0;
  return {
    ...(region ? { region } : {}),
    ...(chosen ? { chosenSearchTerms: [...new Set([...searchTermsOf(chosenRoles), ...local.searchTerms])] } : {}),
    roles: roleFilterOn(env) ? roles : false,
    searchTerms: [...new Set([...searchTermsOf(roles), ...local.searchTerms])],
    sourceSettings: local.sources,
  };
}
