import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runEval } from "../src/eval.js";
import { formatResultsTable, parseRunRecordRows, runResultsTable, RESULTS_TABLE_FILE } from "../src/results-table.js";

const temporary = (): string => mkdtempSync(join(tmpdir(), "job-radar-table-"));

const metrics = { recall: 0.9, precision: 0.5, ndcg: 0.75, mrr: 1 };
const variant = (variantId: string) => ({ variantId, postings: 114, interesting: 30, clearlyFitting: 10, metrics, target: { interestingShare: 0.5, clearlyFittingMissing: 0, met: true } });

/** An invented record shaped like a real one, with posting and profile text planted where a careless change could copy it. */
const record = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  schemaVersion: 1,
  date: "2026-12-12T08:30:00.000Z",
  stage: "bm25",
  versions: { evalApp: "0.0.0", node: "v22.0.0", labelSchema: 1, profileSchema: 1 },
  models: [],
  promptVersion: null,
  reranking: null,
  embeddingModel: null,
  profile: { profileId: "profile-1", profileVersion: 3 },
  queryBuilder: "goals-and-facts",
  bm25: { k1: 1.2, b: 0.75 },
  fusion: null,
  dense: null,
  ks: { recall: 100, precision: 20, ndcg: 20 },
  dataset: { labels: 228, postings: 114, sha256: "abc123" },
  variants: [{ ...variant("backend-platform"), title: "SECRET posting title", company: "SECRET Company" }, variant("data-platform")],
  mean: metrics,
  rankings: null,
  search: null,
  postings: [{ id: "p1", title: "SECRET Staff Engineer", text: "SECRET posting text", company: "SECRET Company", rating: 3 }],
  profile_text: "SECRET profile text: wants a four-day week",
  criteria: "SECRET criteria: remote only",
  ...extra,
});

describe("results table", () => {
  it("holds metrics per stage and variant, model names, the date and the dataset size", () => {
    const table = formatResultsTable(parseRunRecordRows(JSON.stringify(record())));
    expect(table).toContain("| 2026-12-12 | bm25 | backend-platform | 100/20/20 | 0.900 | 0.500 | 0.750 | 1.000 | none | 228 | 114 |");
    expect(table).toContain("| 2026-12-12 | bm25 | data-platform |");
    expect(table).toContain("| 2026-12-12 | bm25 | mean |");
  });

  it("leaves out postings, ratings per posting, the profile and the criteria text", () => {
    const table = formatResultsTable(parseRunRecordRows(JSON.stringify(record())));
    expect(table).not.toContain("SECRET");
    expect(table).not.toContain("profile-1");
    expect(table).not.toContain("abc123");
    expect(table).not.toContain("four-day");
    expect(table).not.toContain("Staff Engineer");
  });

  it("refuses text where a name belongs instead of printing it", () => {
    const longText = "SECRET " + "word ".repeat(40);
    expect(() => parseRunRecordRows(JSON.stringify(record({ models: [longText] })))).toThrow(/models\[0\]/);
    expect(() => parseRunRecordRows(JSON.stringify(record({ embeddingModel: "a | b\nc" })))).toThrow(/embeddingModel/);
    expect(() => parseRunRecordRows(JSON.stringify(record({ variants: [{ ...variant("SECRET profile text\n| x"), metrics }], })))).toThrow(/variantId/);
    expect(() => parseRunRecordRows("not json")).toThrow(/not valid JSON/);
  });

  it("shows the models of each ranking of a fused and reranked run and marks a search as test set", () => {
    const ranking = (name: string) => ({ ranking: name, variants: [variant("backend-platform")], mean: metrics });
    const rows = parseRunRecordRows(
      JSON.stringify(record({ stage: "hard-filters+reranked", models: ["fake-reranker-v1"], embeddingModel: "fake-hashing-v1", rankings: [ranking("bm25"), ranking("dense"), ranking("fused"), ranking("reranked")], search: { split: {} } })),
    );
    const byStage = Object.fromEntries(rows.filter((row) => row.variant === "mean").map((row) => [row.stage, row.models]));
    expect(byStage).toEqual({
      "hard-filters+bm25 (search, test set)": [],
      "hard-filters+dense (search, test set)": ["fake-hashing-v1"],
      "hard-filters+fused (search, test set)": ["fake-hashing-v1"],
      "hard-filters+reranked (search, test set)": ["fake-hashing-v1", "fake-reranker-v1"],
    });
  });

  it("shows n/a for a metric the run could not define", () => {
    const rows = parseRunRecordRows(JSON.stringify(record({ mean: { precision: 0.1, mrr: 0 }, variants: [] })));
    expect(formatResultsTable(rows)).toContain("| mean | 100/20/20 | n/a | 0.100 | n/a | 0.000 |");
  });

  it("the committed table is the layout with an empty body", () => {
    const committed = readFileSync(new URL(`../${RESULTS_TABLE_FILE}`, import.meta.url), "utf8");
    expect(committed).toBe(formatResultsTable([]));
    expect(committed.split("\n").filter((row) => row.startsWith("|"))).toHaveLength(2);
    expect(committed).toContain("maintainer's own ratings");
  });
});

describe("results-table command", () => {
  function runCommand(args: string[]) {
    let stdout = "";
    let stderr = "";
    const exitCode = runResultsTable(args, { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text) });
    return { exitCode, stdout, stderr };
  }

  it("builds the table from the record folder, oldest run first, and writes it with --out", () => {
    const folder = temporary();
    writeFileSync(join(folder, "b.json"), JSON.stringify(record({ date: "2026-12-14T08:30:00.000Z" })));
    writeFileSync(join(folder, "a.json"), JSON.stringify(record({ date: "2026-12-13T08:30:00.000Z" })));
    writeFileSync(join(folder, "notes.txt"), "SECRET not a record");
    const out = join(temporary(), "nested", "table.md");
    const result = runCommand(["--records", folder, "--out", out]);
    expect(result.exitCode).toBe(0);
    const table = readFileSync(out, "utf8");
    expect(table.indexOf("2026-12-13")).toBeLessThan(table.indexOf("2026-12-14"));
    expect(table).not.toContain("SECRET");
  });

  it("prints to the output without --out and names the file of an invalid record", () => {
    const folder = temporary();
    writeFileSync(join(folder, "good.json"), JSON.stringify(record()));
    expect(runCommand(["--records", folder]).stdout).toContain("| bm25 | backend-platform |");
    writeFileSync(join(folder, "bad.json"), JSON.stringify(record({ stage: "SECRET text with spaces" })));
    const result = runCommand(["--records", folder]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("bad.json");
    expect(result.stderr).not.toContain("SECRET");
    expect(result.stdout).toBe("");
  });

  it("fails for a missing folder and an unknown option", () => {
    expect(runCommand(["--records", join(temporary(), "none")]).exitCode).toBe(2);
    expect(runCommand(["--bogus"]).exitCode).toBe(2);
  });

  it("turns a real eval run record into a table without the dataset's content", async () => {
    const recordDirectory = join(temporary(), "runs");
    mkdirSync(recordDirectory, { recursive: true });
    const exitCode = await runEval(["--stage", "reranked"], { stdout: () => undefined, stderr: () => undefined, recordDirectory, now: () => new Date("2026-12-12T08:30:00.000Z") });
    expect(exitCode).toBe(0);
    const { stdout, exitCode: tableExit } = (() => {
      let out = "";
      const code = runResultsTable(["--records", recordDirectory], { stdout: (text) => (out += text), stderr: () => undefined });
      return { stdout: out, exitCode: code };
    })();
    expect(tableExit).toBe(0);
    expect(stdout).toContain("| 2026-12-12 | reranked | backend-platform | 100/20/20 |");
    expect(stdout).toContain("fake-hashing-v1, fake-reranker-v1");
    const labels = readFileSync(new URL("../../../packages/core/test/fixtures/golden-dataset/labels.json", import.meta.url), "utf8");
    const title = /"title":\s*"([^"]+)"/.exec(labels)?.[1];
    expect(title).toBeDefined();
    expect(stdout).not.toContain(title ?? "");
  });
});
