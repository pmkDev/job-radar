import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("the README eval badge", () => {
  const readme = read("README.md");
  const badge = readme.match(/\[!\[[^\]]*\]\((https:\/\/github\.com\/[^)]+)\)\]\((https:\/\/github\.com\/[^)]+)\)/);

  it("shows the scheduled runs of the evals workflow file and links to them", () => {
    expect(badge).not.toBeNull();
    expect(badge?.[1]).toBe("https://github.com/pmkDev/job-radar/actions/workflows/evals.yml/badge.svg?event=schedule");
    expect(badge?.[2]).toBe("https://github.com/pmkDev/job-radar/actions/workflows/evals.yml?query=event%3Aschedule");
    expect(read(".github/workflows/evals.yml")).toMatch(/^ {2}schedule:/m);
    expect(read(".github/workflows/evals.yml")).toMatch(/^name: evals$/m);
  });

  it("carries nothing but the repository path: no token, key or query beyond the event", () => {
    for (const link of [badge?.[1] ?? "", badge?.[2] ?? ""]) {
      expect(link).not.toMatch(/token|key|secret|@/i);
      expect([...new URL(link).searchParams.keys()]).toEqual([link.includes("badge.svg") ? "event" : "query"]);
    }
  });

  it("says that a failed run, including drift, turns it red, and that a baseline changes by pull request", () => {
    // The README keeps one line and links to the full explanation in the AI features reference.
    const details = read("docs/ai-features.md");
    expect(readme).toContain("red means the run failed or a metric drifted beyond its tolerance");
    expect(readme).toContain("(docs/ai-features.md#the-eval-badge)");
    expect(details).toContain("### The eval badge");
    expect(details).toContain("Red means the run failed, which includes a metric that moved beyond its tolerance");
    expect(details).toContain("only through a pull request that writes it with `--update-baseline`");
    // The workflow fails the run on drift, which is what the README sentence relies on.
    expect(read(".github/workflows/evals.yml")).toContain("Fail the run on drift");
  });
});
