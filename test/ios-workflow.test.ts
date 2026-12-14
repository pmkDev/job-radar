import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/ios.yml", import.meta.url), "utf8");

describe("ios workflow", () => {
  it("runs on changes to the app, the core, the sources and itself", () => {
    for (const path of ["apps/ios/**", "packages/core/**", "packages/sources/**", ".github/workflows/ios.yml"]) {
      expect(workflow).toContain(`      - "${path}"\n`);
    }
  });

  it("keeps read-only permissions", () => {
    expect(workflow).toMatch(/^permissions:\n {2}contents: read\n/m);
  });

  it("pins every action to a commit", () => {
    for (const line of workflow.split("\n").filter((l) => l.includes("uses:"))) expect(line).toMatch(/@[0-9a-f]{40} # v/);
  });
});
