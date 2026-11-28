import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { findPrivacyIssues } from "./support/privacy-guard.js";

const root = new URL("..", import.meta.url).pathname;

/** Everything published as sample data: examples, test fixtures and the example profile. */
const PUBLIC_SAMPLE_PATHS = ["examples", "test/fixtures", "profile.example.json"];

function filesUnder(path: string): string[] {
  const absolute = join(root, path);
  if (!existsSync(absolute)) return [];
  if (statSync(absolute).isFile()) return [absolute];
  return readdirSync(absolute).flatMap((entry) => filesUnder(join(path, entry)));
}

describe("repository privacy", () => {
  it("has no personal data in examples, fixtures or the example profile", () => {
    const files = PUBLIC_SAMPLE_PATHS.flatMap(filesUnder);
    expect(files.length).toBeGreaterThan(0);
    const issues = files.flatMap((file) =>
      findPrivacyIssues(relative(root, file), readFileSync(file, "utf8")),
    );
    expect(issues).toEqual([]);
  });

  it("ships an example profile", () => {
    const profile: unknown = JSON.parse(readFileSync(join(root, "profile.example.json"), "utf8"));
    expect(profile).toMatchObject({ name: expect.any(String) });
  });

  it("keeps the local profile out of git", () => {
    const ignored = () =>
      execFileSync("git", ["check-ignore", "--no-index", "-q", "profile.local.json"], { cwd: root });
    expect(ignored).not.toThrow();
  });
});
