import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseOutcomeDatasetText } from "@job-radar/core";
import { runEval } from "../src/eval.js";
import { goldenFolder } from "./support.js";

const historyFile = fileURLToPath(new URL("../../../packages/core/test/fixtures/application-history.json", import.meta.url));
const temporary = (): string => mkdtempSync(join(tmpdir(), "job-radar-outcomes-"));

async function run(args: string[], root: string = temporary()) {
  const recordDirectory = join(temporary(), "runs");
  let stdout = "";
  let stderr = "";
  const exitCode = await runEval(args, { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text), recordDirectory, root, now: () => new Date("2026-12-12T08:30:00.000Z") });
  return { exitCode, stdout, stderr, root, recordDirectory };
}

/** A repository root with the invented history exported to datasets/local/history and the golden profile beside it. */
async function exportedRoot() {
  const exported = await run(["--export-outcomes", historyFile, "--local-outcomes", "history"]);
  expect(exported.exitCode).toBe(0);
  copyFileSync(join(goldenFolder, "profile.json"), join(exported.root, "datasets", "local", "history", "profile.json"));
  return exported;
}

describe("eval command: exporting the outcomes", () => {
  it("writes the outcome dataset to the ignored local folder and says what was left out", async () => {
    const { exitCode, stdout, root } = await run(["--export-outcomes", historyFile, "--local-outcomes", "history"]);
    expect(exitCode).toBe(0);
    const file = join(root, "datasets", "local", "history", "outcomes.json");
    const dataset = parseOutcomeDatasetText(readFileSync(file, "utf8"));
    expect(dataset.outcomes).toHaveLength(38);
    expect(stdout).toContain("38 applications exported");
    expect(stdout).toContain("Left out: 3 pending, 1 without a role variant, 1 duplicate");
    expect(stdout).toContain(file);
  });

  it("holds no notes, dates or events of the applications", async () => {
    const { root } = await run(["--export-outcomes", historyFile, "--local-outcomes", "history"]);
    const text = readFileSync(join(root, "datasets", "local", "history", "outcomes.json"), "utf8");
    for (const leaked of ["Invented note", '"notes"', '"events"', '"appliedOn"']) expect(text).not.toContain(leaked);
  });

  it("reads the applications from a backup file as well", async () => {
    const backup = join(temporary(), "backup.json");
    writeFileSync(backup, JSON.stringify({ format: "job-radar-export", formatVersion: 1, exportedAt: "2026-12-12T12:00:00.000Z", stores: { applications: JSON.parse(readFileSync(historyFile, "utf8")) } }));
    const { exitCode, stdout } = await run(["--export-outcomes", backup, "--local-outcomes", "history"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("38 applications exported");
  });

  it("follows --today and --no-answer-days: a longer period leaves the silent applications pending", async () => {
    const { exitCode, stdout } = await run(["--export-outcomes", historyFile, "--local-outcomes", "history", "--no-answer-days", "90"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("24 applications exported");
    const later = await run(["--export-outcomes", historyFile, "--local-outcomes", "history", "--today", "2027-03-01"]);
    expect(later.stdout).toContain("41 applications exported");
  });

  it("takes the day from the clock when --today is not given", async () => {
    const { stdout } = await run(["--export-outcomes", historyFile, "--local-outcomes", "history"]);
    expect(stdout).toContain("on 2026-12-12");
  });

  it("refuses to write anywhere but the local folder: --local-outcomes is required, and a name cannot leave the folder", async () => {
    const missing = await run(["--export-outcomes", historyFile]);
    expect(missing.exitCode).toBe(2);
    expect(missing.stderr).toContain("--local-outcomes");
    const escaping = await run(["--export-outcomes", historyFile, "--local-outcomes", "../elsewhere"]);
    expect(escaping.exitCode).toBe(2);
  });

  it("refuses a file that is no application history, and writes nothing", async () => {
    const bad = join(temporary(), "bad.json");
    writeFileSync(bad, JSON.stringify({ schemaVersion: 1, applications: [{ id: "x" }] }));
    const { exitCode, stderr, root } = await run(["--export-outcomes", bad, "--local-outcomes", "history"]);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("INVALID_APPLICATION");
    expect(existsSync(join(root, "datasets"))).toBe(false);
  });
});

describe("eval command: the outcome report", () => {
  it("reports the sample size and the place of each outcome class per stage for the invented history", async () => {
    const { root } = await exportedRoot();
    const { exitCode, stdout } = await run(["--local-outcomes", "history"], root);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("Outcomes: 37 applications with an outcome (2 offer, 8 invited, 13 rejected, 14 no answer)");
    expect(stdout).toContain("data-platform 1 (not scored");
    expect(stdout).toMatch(/class\s+n\s+BM25\s+dense\s+fused/);
    expect(stdout).toMatch(/offer\s+2\s+\d\.\d{2}\s+\d\.\d{2}\s+\d\.\d{2}/);
    expect(stdout).toMatch(/stage\s+pairs\s+won\s+share/);
    expect(stdout).toContain("1 scored application has no posting text");
    expect(stdout).not.toContain("anecdotes");
  });

  it("reads an outcome file from a path with the profile beside it or given", async () => {
    const { root } = await exportedRoot();
    const folder = join(root, "datasets", "local", "history");
    const beside = await run(["--outcomes", folder]);
    expect(beside.exitCode).toBe(0);
    const file = join(folder, "outcomes.json");
    const other = temporary();
    const copy = join(other, "outcomes.json");
    copyFileSync(file, copy);
    const given = await run(["--outcomes", copy, "--profile", join(folder, "profile.json")]);
    expect(given.exitCode).toBe(0);
    expect(given.stdout).toBe(beside.stdout);
  });

  it("writes no run record", async () => {
    const { root } = await exportedRoot();
    const { recordDirectory } = await run(["--local-outcomes", "history"], root);
    expect(existsSync(recordDirectory) ? readdirSync(recordDirectory) : []).toEqual([]);
  });

  it("is the same on every run", async () => {
    const { root } = await exportedRoot();
    const first = await run(["--local-outcomes", "history"], root);
    const second = await run(["--local-outcomes", "history"], root);
    expect(second.stdout).toBe(first.stdout);
  });

  it.each([
    ["a dataset", ["--local-outcomes", "history", "--dataset", "x"]],
    ["a stage", ["--local-outcomes", "history", "--stage", "dense"]],
    ["--search", ["--local-outcomes", "history", "--search"]],
    ["--local", ["--local-outcomes", "history", "--local", "x"]],
    ["both --outcomes and --local-outcomes", ["--local-outcomes", "history", "--outcomes", "x"]],
  ])("refuses %s together with outcomes", async (_name, args) => {
    const { exitCode, stderr } = await run(args);
    expect(exitCode).toBe(2);
    expect(stderr).toContain("INVALID_OPTION");
  });

  it("refuses --today and --no-answer-days for a report: only the export settles outcomes", async () => {
    const { exitCode, stderr } = await run(["--local-outcomes", "history", "--today", "2026-12-12"]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain("--export-outcomes");
  });

  it("reports a missing outcome file as invalid configuration", async () => {
    const { exitCode, stderr } = await run(["--local-outcomes", "nothing-here"]);
    expect(exitCode).toBe(2);
    expect(stderr).toContain("INVALID_CONFIG");
  });

  it("reads no outcome file with notes in it", async () => {
    const { root } = await exportedRoot();
    const file = join(root, "datasets", "local", "history", "outcomes.json");
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { outcomes: Array<Record<string, unknown>> };
    const [first] = parsed.outcomes;
    if (first) first["notes"] = "Invented: private";
    mkdirSync(join(root, "datasets", "local", "tainted"), { recursive: true });
    writeFileSync(join(root, "datasets", "local", "tainted", "outcomes.json"), JSON.stringify(parsed));
    copyFileSync(join(goldenFolder, "profile.json"), join(root, "datasets", "local", "tainted", "profile.json"));
    const { exitCode, stderr } = await run(["--local-outcomes", "tainted"], root);
    expect(exitCode).toBe(1);
    expect(stderr).toContain("INVALID_APPLICATION");
  });
});
