import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  END_MARKER,
  parseIssues,
  parseMergedPulls,
  renderOpenWork,
  replaceOpenWork,
  START_MARKER,
  staleIssueText,
} from "../scripts/roadmap-sync.js";

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const repo = "example-owner/example-repo";

// Invented issues in the shape of the GitHub REST issue list.
const apiIssues = [
  { number: 12, title: "Spec B: second feature", labels: [{ name: "enhancement" }], sub_issues_summary: { total: 4, completed: 1, percent_completed: 25 } },
  { number: 3, title: "Spec A: first [draft] feature", labels: [{ name: "enhancement" }, { name: "ready-for-agent" }], sub_issues_summary: { total: 0, completed: 0, percent_completed: 0 } },
  { number: 7, title: "Decide on the layout", labels: [{ name: "ready-for-human" }] },
  { number: 8, title: "A ticket", labels: [{ name: "ready-for-agent" }] },
  { number: 9, title: "A pull request", labels: [{ name: "enhancement" }], pull_request: { url: "x" } },
  { title: "no number" },
];

describe("roadmap sync", () => {
  const issues = parseIssues(apiIssues);

  it("reads issues, leaves out pull requests and malformed entries, and keeps sub-issue counts", () => {
    expect(issues.map((issue) => issue.number)).toEqual([12, 3, 7, 8]);
    expect(issues[0]?.subIssues).toEqual({ total: 4, completed: 1 });
    expect(issues[1]?.subIssues).toBeUndefined();
    expect(parseIssues({ message: "Bad credentials" })).toEqual([]);
  });

  it("lists open specs with their progress and the issues that wait for a person, sorted by number", () => {
    const block = renderOpenWork(repo, issues);
    expect(block.startsWith(START_MARKER)).toBe(true);
    expect(block.endsWith(END_MARKER)).toBe(true);
    const lines = block.split("\n").filter((line) => line.startsWith("- "));
    expect(lines).toEqual([
      "- [#3](https://github.com/example-owner/example-repo/issues/3) Spec A: first draft feature",
      "- [#12](https://github.com/example-owner/example-repo/issues/12) Spec B: second feature (1 of 4 tickets closed)",
      "- [#7](https://github.com/example-owner/example-repo/issues/7) Decide on the layout",
    ]);
    expect(renderOpenWork(repo, [])).toContain("- None.");
  });

  it("replaces only the generated block and reports missing markers", () => {
    const roadmap = `# Roadmap\n\n## Done\n\n- kept\n\n${START_MARKER}\nold\n${END_MARKER}\n\n## Later\n`;
    const { text, found } = replaceOpenWork(roadmap, renderOpenWork(repo, issues));
    expect(found).toBe(true);
    expect(text).toContain("- kept\n");
    expect(text).not.toContain("\nold\n");
    expect(text.endsWith(`${END_MARKER}\n\n## Later\n`)).toBe(true);
    expect(replaceOpenWork("# Roadmap\n", "x")).toEqual({ text: "# Roadmap\n", found: false });
  });

  it("is stale when the block differs from the issues, and lists the pull requests merged since the last change", () => {
    const current = `# Roadmap\n\n${renderOpenWork(repo, issues)}\n`;
    const merged = parseMergedPulls(
      [
        { number: 21, title: "Later change", merged_at: "2030-01-03T00:00:00Z" },
        { number: 20, title: "Earlier change", merged_at: "2030-01-01T00:00:00Z" },
        { number: 22, title: "Closed without merge", merged_at: null },
      ],
      "2030-01-02T00:00:00Z",
    );
    expect(merged.map((pull) => pull.number)).toEqual([21]);

    const upToDate = staleIssueText({ repo, roadmap: current, issues, lastRoadmapChange: "2030-01-02T00:00:00Z", mergedSince: merged });
    expect(upToDate.stale).toBe(false);

    const withNewSpec = [...issues, { number: 30, title: "Spec C", labels: ["enhancement"] }];
    const stale = staleIssueText({ repo, roadmap: current, issues: withNewSpec, lastRoadmapChange: "2030-01-02T00:00:00Z", mergedSince: merged, runUrl: "https://example.invalid/run/1" });
    expect(stale.stale).toBe(true);
    expect(stale.title).toBe("Roadmap is out of date");
    expect(stale.body).toContain("Run `npm run roadmap`");
    expect(stale.body).toContain("(2030-01-02)");
    expect(stale.body).toContain("[#21](https://github.com/example-owner/example-repo/issues/21) Later change");
    expect(stale.body).toContain("https://example.invalid/run/1");

    expect(staleIssueText({ repo, roadmap: "# Roadmap\n", issues, lastRoadmapChange: "x", mergedSince: [] }).stale).toBe(true);
  });

  it("ROADMAP.md has the generated block, and the weekly workflow checks it with separate read and write jobs", () => {
    const roadmap = read("ROADMAP.md");
    expect(roadmap.indexOf(START_MARKER)).toBeGreaterThan(0);
    expect(roadmap.indexOf(END_MARKER)).toBeGreaterThan(roadmap.indexOf(START_MARKER));
    expect(JSON.parse(read("package.json")).scripts.roadmap).toContain("scripts/roadmap-sync.ts");

    const workflow = read(".github/workflows/roadmap.yml");
    expect(workflow).toMatch(/^ {2}schedule:/m);
    expect(workflow).toMatch(/^permissions:\n {2}contents: read$/m);
    // Only the issue job may write issues, and nothing may write contents.
    expect(workflow.match(/issues: write/g)).toHaveLength(1);
    expect(workflow).not.toMatch(/contents: write/);
    for (const use of workflow.match(/uses: \S+/g) ?? []) expect(use).toMatch(/@[0-9a-f]{40}$/);
  });
});
