import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { parseProfileText } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import {
  findBaselineIssues,
  findDatasetIssues,
  findJobDataIssues,
  findLocalDataPathIssues,
  findSecretIssues,
  isApplicationHistoryText,
  isLabelDatasetText,
  sampleDataPaths,
  scanForPrivacyIssues,
  scanForSecretIssues,
} from "./support/privacy-guard.js";

const root = fileURLToPath(new URL("..", import.meta.url));

/** The regular files git tracks in the working tree; symbolic links and files deleted but not yet committed are left out. */
function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "" && lstatSync(join(root, path), { throwIfNoEntry: false })?.isFile() === true);
}

function git(...args: string[]): void {
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
}

describe("repository privacy", () => {
  it("has no personal data in examples, fixtures or the example profile", () => {
    expect(scanForPrivacyIssues(root, sampleDataPaths(root))).toEqual([]);
  });

  it("ships an example profile in the current profile schema", () => {
    const profile = parseProfileText(readFileSync(join(root, "profile.example.json"), "utf8"));
    expect(profile.variants.length).toBeGreaterThan(0);
  });

  it("keeps local posting texts out of git", () => {
    expect(() => git("check-ignore", "--no-index", "-q", "test/local/posting.txt")).not.toThrow();
    const tracked = execFileSync("git", ["ls-files", "test/local"], { cwd: root, encoding: "utf8" });
    expect(tracked).toBe("");
  });

  it("keeps the local profile out of git", () => {
    expect(() => git("check-ignore", "--no-index", "-q", "profile.local.json")).not.toThrow();
    expect(() => git("ls-files", "--error-unmatch", "profile.local.json")).toThrow();
  });

  it("scans the fixtures of every package and app", () => {
    expect(sampleDataPaths(root)).toEqual(
      expect.arrayContaining(["packages/core/test/fixtures", "packages/sources/test/fixtures", "apps/cli/test/fixtures"]),
    );
  });

  it.each([
    ".job-radar/companies.json",
    ".job-radar/snapshot.json",
    ".job-radar/presets.json",
    ".job-radar/cache/0123abcd.json",
    ".env",
    ".env.local",
    "companies.local.json",
  ])("keeps the local file %s out of git", (path) => {
    expect(() => git("check-ignore", "--no-index", "-q", path)).not.toThrow();
  });

  it("lets the example environment file with empty values be committed", () => {
    expect(() => git("check-ignore", "--no-index", "-q", ".env.example")).toThrow();
  });

  it("lets the Docker example file be committed", () => {
    expect(() => git("check-ignore", "--no-index", "-q", ".env.docker.example")).toThrow();
  });

  it("keeps the Docker example file to settings, with no value for a key, token or secret", () => {
    const values = parseEnv(readFileSync(join(root, ".env.docker.example"), "utf8"));
    expect(Object.keys(values).length).toBeGreaterThan(0);
    const secrets = Object.entries(values).filter(([name, value]) => /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i.test(name) && value !== "");
    expect(secrets).toEqual([]);
  });

  it("tracks no local data, company list, environment file, snapshot or ignored file", () => {
    const tracked = trackedFiles();
    expect(findLocalDataPathIssues(tracked)).toEqual([]);
    expect(execFileSync("git", ["ls-files", "-ci", "--exclude-standard"], { cwd: root, encoding: "utf8" })).toBe("");
    const snapshots = tracked
      .filter((path) => path.endsWith(".json") && !path.endsWith("package-lock.json"))
      .flatMap((path) => findJobDataIssues(path, readFileSync(join(root, path), "utf8")));
    expect(snapshots).toEqual([]);
  });

  it("keeps the local dataset folder out of git", () => {
    expect(() => git("check-ignore", "--no-index", "-q", "datasets/local/ratings.json")).not.toThrow();
    expect(() => git("check-ignore", "--no-index", "-q", "datasets/local/nested/export.json")).not.toThrow();
    expect(execFileSync("git", ["ls-files", "datasets/local"], { cwd: root, encoding: "utf8" })).toBe("");
  });

  it("keeps real application exports and outcomes in the ignored local folder", () => {
    expect(() => git("check-ignore", "--no-index", "-q", "datasets/local/history/outcomes.json")).not.toThrow();
    expect(() => git("check-ignore", "--no-index", "-q", "datasets/local/history/applications.json")).not.toThrow();
  });

  it("tracks no dataset file in the local folder and none outside the invented fixtures", () => {
    expect(findDatasetIssues(trackedFiles(), (path) => readFileSync(join(root, path), "utf8"))).toEqual([]);
  });

  it("has no email, token or key value in the dataset files of the tracked fixtures", () => {
    const fixtureDatasets = trackedFiles().filter((path) => path.endsWith(".json") && /(?:^|\/)test\/fixtures\//.test(path) && (isLabelDatasetText(readFileSync(join(root, path), "utf8")) || isApplicationHistoryText(readFileSync(join(root, path), "utf8"))));
    expect(fixtureDatasets.length).toBeGreaterThan(0);
    expect(fixtureDatasets).toContain("packages/core/test/fixtures/application-history.json");
    expect(scanForPrivacyIssues(root, fixtureDatasets)).toEqual([]);
    expect(scanForSecretIssues(root, fixtureDatasets)).toEqual([]);
  });

  it("keeps the committed eval baselines to aggregate numbers, models and dates from the invented golden dataset", () => {
    const goldenLabels = readFileSync(join(root, "packages/core/test/fixtures/golden-dataset/labels.json"), "utf8");
    const goldenSha256 = createHash("sha256").update(goldenLabels).digest("hex");
    const baselines = trackedFiles().filter((path) => /^apps\/eval\/baselines\/[^/]+\.json$/.test(path) && !path.endsWith(".thresholds.json"));
    expect(baselines.length).toBeGreaterThan(0);
    expect(baselines.flatMap((path) => findBaselineIssues(path, readFileSync(join(root, path), "utf8"), goldenSha256))).toEqual([]);
    expect(scanForPrivacyIssues(root, ["apps/eval/baselines"])).toEqual([]);
  });

  it("has no API key or bearer value in code, fixtures or docs", () => {
    const issues = trackedFiles()
      .filter((path) => !path.endsWith("package-lock.json"))
      .flatMap((path) => findSecretIssues(path, readFileSync(join(root, path), "utf8")));
    expect(issues).toEqual([]);
  });
});
