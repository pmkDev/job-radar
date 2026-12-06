import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memoryCacheStore } from "@job-radar/core";
import { runCli } from "../src/cli.js";

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-05T12:00:00.000Z");
/** Obviously not a real key. */
const BA_KEY = "placeholder-ba-key";

async function status(env: Record<string, string>, snapshot?: unknown) {
  const directory = join(mkdtempSync(join(tmpdir(), "job-radar-status-")), ".job-radar");
  if (snapshot !== undefined) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "snapshot.json"), typeof snapshot === "string" ? snapshot : JSON.stringify(snapshot));
  }
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli(["status"], {
    env,
    directory,
    now: () => NOW,
    cache: memoryCacheStore(),
    transport: async () => {
      throw new Error("status must not send a request");
    },
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
  });
  return { exitCode, stdout, stderr };
}

/** The table row that starts with the label. */
function row(stdout: string, label: string): string {
  const line = stdout.split("\n").find((candidate) => candidate.startsWith(label));
  expect(line, `row for ${label}`).toBeDefined();
  return line ?? "";
}

describe("job-radar status", () => {
  it("lists every source with whether it is active, from the default selection", async () => {
    const { exitCode, stdout, stderr } = await status({});
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(row(stdout, "Ashby")).toMatch(/^Ashby\s+yes\b/);
    expect(row(stdout, "Bundesagentur für Arbeit")).toMatch(/^Bundesagentur für Arbeit\s+no\b/);
  });

  it("follows JOB_RADAR_SOURCES for the active sources", async () => {
    const { stdout } = await status({ JOB_RADAR_SOURCES: "ba" });
    expect(row(stdout, "Bundesagentur für Arbeit")).toMatch(/\byes\b/);
    expect(row(stdout, "Ashby")).toMatch(/^Ashby\s+no\b/);
  });

  it("shows for each declared key whether it is set, never its value", async () => {
    const withKey = await status({ JOB_RADAR_BA_API_KEY: BA_KEY });
    expect(row(withKey.stdout, "Bundesagentur für Arbeit")).toContain("JOB_RADAR_BA_API_KEY: set");
    expect(withKey.stdout + withKey.stderr).not.toContain(BA_KEY);

    const without = await status({});
    expect(row(without.stdout, "Bundesagentur für Arbeit")).toContain("JOB_RADAR_BA_API_KEY: not set (required)");
    expect(row(without.stdout, "Himalayas")).toContain("JOB_RADAR_HIMALAYAS_API_KEY: not set (optional)");

    const blank = await status({ JOB_RADAR_BA_API_KEY: "   " });
    expect(row(blank.stdout, "Bundesagentur für Arbeit")).toContain("not set");
  });

  it("shows the age of the snapshot and of each source's data", async () => {
    const snapshot = {
      fetchedAt: new Date(NOW - 5 * HOUR).toISOString(),
      jobs: [],
      sources: [
        { source: "ashby", cacheAgeMs: HOUR, state: "ok" },
        { source: "lever", state: "ok" },
        { source: "ba", state: "skipped", note: "no key" },
        { source: "greenhouse", state: "error", cacheAgeMs: HOUR },
      ],
    };
    const { stdout } = await status({}, snapshot);
    expect(stdout).toContain("Snapshot: 5 h old");
    expect(row(stdout, "Ashby")).toMatch(/\b6 h\b/);
    expect(row(stdout, "Lever")).toMatch(/\b5 h\b/);
    expect(row(stdout, "Greenhouse")).toMatch(/^Greenhouse\s+yes\s+-\s/);
    expect(row(stdout, "Bundesagentur für Arbeit")).toMatch(/^Bundesagentur für Arbeit\s+no\s+-\s/);
    expect(row(stdout, "Personio")).toMatch(/^Personio\s+yes\s+-\s/);
  });

  it("says so when there is no snapshot or it cannot be read", async () => {
    expect((await status({})).stdout).toContain("Snapshot: none yet");
    expect((await status({}, "not json")).stdout).toContain("Snapshot: unreadable");
    expect((await status({}, { fetchedAt: 5, sources: "x" })).stdout).toContain("Snapshot: unreadable");
  });

  it("names the environment file and the cache directory", async () => {
    const { stdout } = await status({ JOB_RADAR_ENV_FILE: "/somewhere/keys.env", JOB_RADAR_CACHE_DIR: "/somewhere/cache" });
    expect(stdout).toContain("Environment file: /somewhere/keys.env");
    expect(stdout).toContain("Cache directory: /somewhere/cache");
  });

  it("takes no arguments", async () => {
    const exitCode = await runCli(["status", "extra"], { stdout: () => undefined, stderr: () => undefined, env: {} });
    expect(exitCode).toBe(2);
  });
});
