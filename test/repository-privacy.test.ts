import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { scanForPrivacyIssues } from "./support/privacy-guard.js";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Everything published as sample data: examples, test fixtures and the example profile. */
const PUBLIC_SAMPLE_PATHS = [
  "examples",
  "packages/core/test/fixtures",
  "packages/sources/test/fixtures",
  "profile.example.json",
];

function git(...args: string[]): void {
  execFileSync("git", args, { cwd: root, stdio: "ignore" });
}

describe("repository privacy", () => {
  it("has no personal data in examples, fixtures or the example profile", () => {
    expect(scanForPrivacyIssues(root, PUBLIC_SAMPLE_PATHS)).toEqual([]);
  });

  it("ships an example profile", () => {
    const profile: unknown = JSON.parse(readFileSync(join(root, "profile.example.json"), "utf8"));
    expect(profile).toMatchObject({ name: expect.any(String) });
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
});
