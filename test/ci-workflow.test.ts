import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

describe("ci workflow", () => {
  it("keeps the required check names", () => {
    for (const name of ["ci", "gitleaks"]) expect(workflow).toContain(`    name: ${name}\n`);
  });

  it("runs the pin guard and makes the ci job depend on it", () => {
    expect(workflow).toContain("name: pin-guard");
    expect(workflow).toMatch(/needs: \[[^\]]*\bpin-guard\b[^\]]*\]/);
    expect(workflow).toContain("pin:guard -- check");
  });

  it("reruns when the description is edited, and keeps read-only permissions", () => {
    expect(workflow).toContain("types: [opened, synchronize, reopened, edited]");
    expect(workflow).toMatch(/^permissions:\n {2}contents: read\n/m);
  });

  it("pins every action to a commit", () => {
    for (const line of workflow.split("\n").filter((l) => l.includes("uses:"))) expect(line).toMatch(/@[0-9a-f]{40} # v/);
  });
});
