import { describe, expect, it } from "vitest";
import { JobRadarError, rankJobs, RANK_STAGES, type Embedder, type ProfileMaster, type ProfileVariant, type RankableJob } from "@job-radar/core";

/** Invented data only. */
const job = (id: string, title: string, descriptionText?: string): RankableJob => ({
  id,
  source: "fakeboard",
  company: "Quillfeather Example GmbH",
  title,
  locations: ["Berlin"],
  workModel: "remote",
  remote: true,
  url: `https://fakeboard.invalid/${id}`,
  ...(descriptionText === undefined ? {} : { descriptionText }),
});

const master: ProfileMaster = { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] };

const variant: ProfileVariant = { id: "test-variant", label: "Test", targetRole: "Backend Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] };

const VOCABULARY = ["backend", "engineer", "cook", "soup"];

/** A fake embedding model: one dimension per vocabulary word, counting its occurrences. */
const countingEmbedder: Embedder = {
  model: "fake-counts-v1",
  async embed(texts) {
    return texts.map((text) => {
      const words = text.toLowerCase().split(/[^a-z]+/);
      return VOCABULARY.map((word) => words.filter((candidate) => candidate === word).length);
    });
  },
};

const bm25 = { queryBuilder: "target-role" as const, master };
const dense = { embedder: countingEmbedder, queryBuilder: "target-role" as const, master };

/**
 * The query "Backend Engineer" is [1, 1, 0, 0]. BM25 weighs term counts against the length, the dense stage the angle to
 * the query, so the two rankings differ (ranks as the stages give them):
 *   p1 "Backend" + "Engineer Engineer Engineer": lexical 1, dense 2
 *   p2 "Backend Engineer":                        lexical 2, dense 1
 *   p3 "Cook" + "soup":                           lexical 5, dense 5 (no term in common with the query)
 *   p4 "Engineer" + "soup soup":                  lexical 4, dense 3
 *   p5 "Backend Backend Backend" + "soup cook cook cook cook cook cook": lexical 3, dense 4
 */
const jobs = [
  job("p1", "Backend", "Engineer Engineer Engineer"),
  job("p2", "Backend Engineer"),
  job("p3", "Cook", "soup"),
  job("p4", "Engineer", "soup soup"),
  job("p5", "Backend Backend Backend", "soup cook cook cook cook cook cook"),
];

describe("rankJobs: the fusion stage", () => {
  it("follows the dense stage and does not run without options.fusion", async () => {
    expect(RANK_STAGES.at(-2)).toBe("fused");
    const result = await rankJobs(jobs, variant, { bm25, dense });
    expect(result.jobs.every((entry) => entry.fused === undefined)).toBe(true);
    expect(result.stages.at(-2)).toMatchObject({ stage: "fused", ran: false });
  });

  it("fuses the lexical and the dense rank by hand-computed scores and keeps all three ranks", async () => {
    const result = await rankJobs(jobs, variant, { bm25, dense, fusion: { constant: 10 } });
    // With the constant 10: p1 = 1/11 + 1/12, p2 = 1/12 + 1/11 (a tie with p1), p4 = 1/14 + 1/13, p5 = 1/13 + 1/14
    // (a tie with p4), p3 = 2/15. A tie goes to the better single rank, then to the order the stage received, which is
    // the dense order: p2 before p1, p4 before p5.
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["p2", "p1", "p4", "p5", "p3"]);
    expect(result.jobs.map((entry) => [entry.lexical?.rank, entry.dense?.rank, entry.fused?.lexicalRank, entry.fused?.denseRank, entry.fused?.rank])).toEqual([
      [2, 1, 2, 1, 1],
      [1, 2, 1, 2, 2],
      [4, 3, 4, 3, 3],
      [3, 4, 3, 4, 4],
      [5, 5, 5, 5, 5],
    ]);
    const scores = result.jobs.map((entry) => entry.fused?.score);
    for (const [index, expected] of [1 / 11 + 1 / 12, 1 / 11 + 1 / 12, 1 / 13 + 1 / 14, 1 / 13 + 1 / 14, 2 / 15].entries()) expect(scores[index]).toBeCloseTo(expected, 12);
    expect(result.stages.at(-2)).toMatchObject({ stage: "fused", ran: true, received: 5, kept: 5, dropped: [] });
  });

  it("returns the jobs in fused order, which is neither stage's order where the stages disagree", async () => {
    const lexicalOnly = await rankJobs(jobs, variant, { bm25 });
    const denseOnly = await rankJobs(jobs, variant, { dense });
    const both = await rankJobs(jobs, variant, { bm25, dense, fusion: {} });
    const order = (result: typeof both): string[] => result.jobs.map((entry) => entry.job.id);
    expect(order(lexicalOnly)).toEqual(["p1", "p2", "p5", "p4", "p3"]);
    expect(order(denseOnly)).toEqual(["p2", "p1", "p4", "p5", "p3"]);
    expect(order(both)).toEqual(["p2", "p1", "p4", "p5", "p3"]);
    expect(both.jobs[0]?.fused?.score).toBeCloseTo(1 / 61 + 1 / 62, 12);
  });

  it("fuses the one ranking that ran when the other stage is off: the order stays as that stage made it", async () => {
    const denseOnly = await rankJobs(jobs, variant, { dense });
    const fused = await rankJobs(jobs, variant, { dense, fusion: {}, stages: { bm25: false } });
    expect(fused.jobs.map((entry) => entry.job.id)).toEqual(denseOnly.jobs.map((entry) => entry.job.id));
    for (const entry of fused.jobs) {
      expect(entry.lexical).toBeUndefined();
      expect(entry.fused?.lexicalRank).toBeUndefined();
      expect(entry.fused?.denseRank).toBe(entry.dense?.rank);
      expect(entry.fused?.score).toBeCloseTo(1 / (60 + (entry.dense?.rank ?? 0)), 12);
    }
  });

  it("passes the candidates on unchanged when no stage before it ranked them", async () => {
    const result = await rankJobs(jobs, variant, { fusion: {} });
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(result.jobs.every((entry) => entry.fused === undefined)).toBe(true);
    expect(result.stages.at(-2)).toMatchObject({ stage: "fused", ran: false });
    const switchedOff = await rankJobs(jobs, variant, { bm25, dense, fusion: {}, stages: { bm25: false, dense: false } });
    expect(switchedOff.jobs.map((entry) => entry.job.id)).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(switchedOff.jobs.every((entry) => entry.fused === undefined)).toBe(true);
  });

  it("refuses a fusion constant that is negative or not a number before any stage runs", async () => {
    for (const constant of [-1, Number.NaN]) await expect(rankJobs(jobs, variant, { fusion: { constant } })).rejects.toThrow(JobRadarError);
  });
});
