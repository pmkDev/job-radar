import {
  isJobSummary,
  JOB_RADAR_ERROR_CODES,
  JobRadarError,
  type JobRadarErrorCode,
  type PageOrigin,
  type RunResult,
  type SourceError,
  type SourcePlugin,
  type SourceState,
  type SourceStatus,
} from "@job-radar/core";
import { radarView, type RadarView } from "./radar.js";

/** A snapshot file the CLI wrote (`job-radar snapshot`): when it was taken and the run's sources and jobs. */
export interface Snapshot {
  /** ISO 8601. */
  fetchedAt: string;
  result: RunResult;
}

const STATES: readonly SourceState[] = ["ok", "partial", "error", "skipped"];
const ORIGINS: readonly PageOrigin[] = ["cache", "unchanged", "loaded", "old"];
const FILTER_REASONS = ["age", "region", "role", "duplicates"] as const;

function unreadable(reason: string): JobRadarError {
  return new JobRadarError("INVALID_CONFIG", `The snapshot file cannot be read: ${reason}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isErrorCode(value: unknown): value is JobRadarErrorCode {
  return JOB_RADAR_ERROR_CODES.some((code) => code === value);
}

function sourceError(value: unknown): SourceError {
  if (!isRecord(value)) throw unreadable("a source error is no object");
  const { target, code, message } = value;
  if (typeof target !== "string" || typeof message !== "string" || !isErrorCode(code)) throw unreadable("a source error lacks its target, code or message");
  return { target, code, message };
}

function pagesOf(value: unknown): Record<PageOrigin, number> {
  if (!isRecord(value)) throw unreadable("a source has no page counts");
  const pages = { cache: 0, unchanged: 0, loaded: 0, old: 0 };
  for (const origin of ORIGINS) {
    const count = value[origin];
    if (!isCount(count)) throw unreadable("a source has no page counts");
    pages[origin] = count;
  }
  return pages;
}

function filteredOf(value: unknown): Pick<SourceStatus, "filtered"> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw unreadable("a source's filter counts are no object");
  const filtered: NonNullable<SourceStatus["filtered"]> = {};
  for (const reason of FILTER_REASONS) {
    const count = value[reason];
    if (count === undefined) continue;
    if (!isCount(count)) throw unreadable("a source's filter count is no number");
    filtered[reason] = count;
  }
  return { filtered };
}

function sourceStatus(value: unknown): SourceStatus {
  if (!isRecord(value)) throw unreadable("a source is no object");
  const { source, label, kind, state, jobs, requests, bytes, dropped, cacheAgeMs, errors, note } = value;
  if (typeof source !== "string" || typeof label !== "string") throw unreadable("a source has no id or label");
  if (kind !== "board" && kind !== "aggregator") throw unreadable(`source ${source} has an unknown kind`);
  const knownState = STATES.find((candidate) => candidate === state);
  if (knownState === undefined) throw unreadable(`source ${source} has an unknown state`);
  if (!isCount(jobs) || !isCount(requests) || !isCount(bytes) || !isCount(dropped)) throw unreadable(`source ${source} lacks its counts`);
  if (cacheAgeMs !== undefined && !isCount(cacheAgeMs)) throw unreadable(`source ${source} has an invalid cache age`);
  if (note !== undefined && typeof note !== "string") throw unreadable(`source ${source} has an invalid note`);
  if (!Array.isArray(errors)) throw unreadable(`source ${source} has no error list`);
  return {
    source,
    label,
    kind,
    state: knownState,
    jobs,
    requests,
    pages: pagesOf(value["pages"]),
    bytes,
    dropped,
    errors: errors.map(sourceError),
    ...(cacheAgeMs === undefined ? {} : { cacheAgeMs }),
    ...filteredOf(value["filtered"]),
    ...(note === undefined ? {} : { note }),
  };
}

/** Reads a snapshot file. Throws a `JobRadarError` (`INVALID_CONFIG`) for anything that is not a complete snapshot. */
export function parseSnapshot(text: string): Snapshot {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw unreadable("it is not JSON");
  }
  if (!isRecord(value)) throw unreadable("it is no object");
  const { fetchedAt, sources, jobs } = value;
  if (typeof fetchedAt !== "string" || Number.isNaN(Date.parse(fetchedAt))) throw unreadable("it has no date");
  if (!Array.isArray(sources) || !Array.isArray(jobs)) throw unreadable("it has no sources or jobs");
  if (!jobs.every(isJobSummary)) throw unreadable("a job lacks a field or has one of the wrong type");
  return { fetchedAt, result: { sources: sources.map(sourceStatus), jobs } };
}

/** What the radar shows for a snapshot: its jobs and sources; a source the snapshot did not run is off. */
export function snapshotView(plugins: readonly SourcePlugin[], snapshot: Snapshot): RadarView {
  return { ...radarView(plugins, snapshot.result, undefined, "any"), fetchedAt: Date.parse(snapshot.fetchedAt) };
}
