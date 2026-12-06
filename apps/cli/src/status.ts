import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { SourcePlugin } from "@job-radar/core";
import { envFilePath } from "@job-radar/core/node";
import { formatAge, selectedPlugins } from "./snapshot.js";

export interface StatusIo {
  stdout: (text: string) => void;
  env: Readonly<Record<string, string | undefined>>;
  directory: string;
  plugins: readonly SourcePlugin[];
  cacheDirectory: string;
  now: () => number;
}

/** When the snapshot was taken and, per source, how old its data was then (milliseconds). */
interface SnapshotAges {
  fetchedAt: number;
  /** Age of the oldest page a source's data came from, at the time of the run, by source id. */
  cacheAgeMs: ReadonlyMap<string, number>;
  sources: ReadonlySet<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The ages in `snapshot.json`; `none` when there is no file, `unreadable` when it is not a snapshot. */
async function readSnapshotAges(directory: string): Promise<SnapshotAges | "none" | "unreadable"> {
  let text: string;
  try {
    text = await readFile(join(directory, "snapshot.json"), "utf8");
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT" ? "none" : "unreadable";
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "unreadable";
  }
  if (!isRecord(value) || typeof value["fetchedAt"] !== "string" || !Array.isArray(value["sources"])) return "unreadable";
  const fetchedAt = Date.parse(value["fetchedAt"]);
  if (Number.isNaN(fetchedAt)) return "unreadable";
  const cacheAgeMs = new Map<string, number>();
  const sources = new Set<string>();
  for (const entry of value["sources"]) {
    if (!isRecord(entry) || typeof entry["source"] !== "string") continue;
    // A source that was skipped or failed in that run has no data.
    if (entry["state"] !== "ok" && entry["state"] !== "partial") continue;
    sources.add(entry["source"]);
    if (typeof entry["cacheAgeMs"] === "number") cacheAgeMs.set(entry["source"], entry["cacheAgeMs"]);
  }
  return { fetchedAt, cacheAgeMs, sources };
}

function keysOf(plugin: SourcePlugin, env: StatusIo["env"]): string {
  if (plugin.credentials.length === 0) return "-";
  return plugin.credentials
    .map(({ envVar, required }) => `${envVar}: ${env[envVar]?.trim() ? "set" : `not set (${required ? "required" : "optional"})`}`)
    .join(", ");
}

export function table(rows: readonly (readonly string[])[]): string {
  const widths = rows[0]?.map((_cell, column) => Math.max(...rows.map((row) => row[column]?.length ?? 0))) ?? [];
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join("  ").trimEnd()).join("\n");
}

/** Prints the sources, whether each is active, which keys are set (never their values) and the age of the data. Sends no request. */
export async function runStatus(io: StatusIo): Promise<number> {
  const active = new Set(selectedPlugins(io.env, io.plugins).map(({ id }) => id));
  const snapshot = await readSnapshotAges(io.directory);
  const now = io.now();
  const dataAge = (id: string): string => {
    if (typeof snapshot === "string" || !snapshot.sources.has(id)) return "-";
    return formatAge(Math.max(0, now - snapshot.fetchedAt) + (snapshot.cacheAgeMs.get(id) ?? 0));
  };
  const rows = [
    ["Source", "Active", "Data age", "Keys"],
    ...io.plugins.map((plugin) => [plugin.label, active.has(plugin.id) ? "yes" : "no", dataAge(plugin.id), keysOf(plugin, io.env)]),
  ];
  const snapshotLine =
    snapshot === "none" ? "none yet; run `job-radar snapshot`" : snapshot === "unreadable" ? "unreadable" : `${formatAge(Math.max(0, now - snapshot.fetchedAt))} old`;
  const envFile = envFilePath(io.env, io.directory);
  io.stdout(
    `${table(rows)}\n\nSnapshot: ${snapshotLine}\nEnvironment file: ${envFile} (${existsSync(envFile) ? "found" : "not found; run `job-radar setup`"})\nCache directory: ${io.cacheDirectory}\n`,
  );
  return 0;
}
