import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  JobRadarError,
  parseLabelDatasetText,
  parseProfileText,
  rankJobs,
  RANK_STAGES,
  type ProfileMaster,
  type ProfileVariant,
  type RankableJob,
} from "@job-radar/core";

/** Invented texts and postings only; the dataset is the invented golden dataset. */
const folder = new URL("./fixtures/golden-dataset/", import.meta.url);
const read = (name: string): string => readFileSync(new URL(name, folder), "utf8");

const dataset = parseLabelDatasetText(read("labels.json"));
const profile = parseProfileText(read("profile.json"));
const manifest = JSON.parse(read("manifest.json")) as {
  lexicalCases: Record<string, { positives: string[]; negatives: string[] }>;
};

const goldenJobs: RankableJob[] = [...new Map(dataset.labels.map((label) => [label.snapshot.id, label.snapshot])).values()].map(
  ({ text, sourceId, url, ...rest }) => ({ ...rest, source: sourceId, url: url ?? "", descriptionText: text }),
);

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

const master: ProfileMaster = {
  positions: [],
  skills: [{ id: "skill-rust", name: "Rust" }],
  languages: [],
  education: [],
  certifications: [],
  contact: [],
};

const variant: ProfileVariant = {
  id: "test-variant",
  label: "Test",
  targetRole: "Backend Engineer",
  rolePresets: [],
  skillWeights: [{ skill: "Rust", weight: 3 }],
  conditions: {},
  factIds: ["skill-rust"],
};

describe("rankJobs: the lexical stage", () => {
  it("follows the full-text stage and does not run without options.bm25", async () => {
    expect(RANK_STAGES.slice(-4)).toEqual(["bm25", "dense", "fused", "reranked"]);
    const jobs = [job("t1", "Cook"), job("t2", "Rust Backend Engineer")];
    const result = await rankJobs(jobs, variant);
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["t1", "t2"]);
    expect(result.jobs[0]?.lexical).toBeUndefined();
    expect(result.stages.find((stage) => stage.stage === "bm25")).toMatchObject({ stage: "bm25", ran: false, received: 2, kept: 2 });
  });

  it("returns every job with its rank and score, best first", async () => {
    const jobs = [
      job("t1", "Cook", "You will cook for the team in our canteen."),
      job("t2", "Backend Engineer", "Build services in Rust. Rust is our main language."),
      job("t3", "Backend Engineer", "Build services in Go."),
    ];
    const result = await rankJobs(jobs, variant, { bm25: { master } });
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["t2", "t3", "t1"]);
    expect(result.jobs.map((entry) => entry.lexical?.rank)).toEqual([1, 2, 3]);
    const scores = result.jobs.map((entry) => entry.lexical?.score ?? Number.NaN);
    expect(scores[0]).toBeGreaterThan(scores[1]!);
    expect(scores[1]).toBeGreaterThan(0);
    expect(scores[2]).toBe(0);
    expect(result.stages.find((stage) => stage.stage === "bm25")).toMatchObject({ stage: "bm25", ran: true, received: 3, kept: 3, dropped: [] });
  });

  it("ranks jobs with equal scores in the order they came in", async () => {
    const jobs = [job("t1", "Cook"), job("t2", "Baker"), job("t3", "Waiter")];
    const result = await rankJobs(jobs, variant, { bm25: { master } });
    expect(result.jobs.map((entry) => [entry.job.id, entry.lexical?.rank])).toEqual([["t1", 1], ["t2", 2], ["t3", 3]]);
  });

  it("ranks only the jobs the hard filters kept", async () => {
    const strict: ProfileVariant = { ...variant, conditions: { workModels: ["hybrid"] } };
    const jobs = [job("t1", "Rust Engineer"), { ...job("t2", "Rust Engineer"), workModel: "hybrid" as const }];
    const result = await rankJobs(jobs, strict, { bm25: { master } });
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["t2"]);
    expect(result.jobs[0]?.lexical?.rank).toBe(1);
  });

  it("reads the full text that the full-text stage loaded", async () => {
    const jobs = [job("t1", "Engineer"), job("t2", "Engineer")];
    const result = await rankJobs(jobs, variant, {
      fullText: { load: async ({ id }) => (id === "t2" ? "We write Rust all day, Rust everywhere." : "We write Go all day.") },
      bm25: { master },
    });
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["t2", "t1"]);
  });

  it("matches German postings with gendered titles and inflected words", async () => {
    const german: ProfileVariant = { ...variant, targetRole: "Backend Entwickler", skillWeights: [], factIds: [] };
    const jobs = [job("t1", "Koch (m/w/d)", "Du kochst für das Team."), job("t2", "Backend-Entwickler*in", "Du entwickelst Backend Dienste.")];
    const result = await rankJobs(jobs, german, { bm25: { master, queryBuilder: "goals" } });
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["t2", "t1"]);
  });

  it("changes the order with the query builder", async () => {
    // The target role names a cook; the facts name Rust.
    const mixed: ProfileVariant = { ...variant, targetRole: "Cook" };
    const jobs = [job("t1", "Cook", "Cook in a canteen."), job("t2", "Engineer", "Rust Rust Rust services.")];
    const byRole = await rankJobs(jobs, mixed, { bm25: { master, queryBuilder: "target-role" } });
    const withFacts = await rankJobs(jobs, mixed, { bm25: { master, queryBuilder: "goals-and-facts" } });
    expect(byRole.jobs[0]?.job.id).toBe("t1");
    expect(withFacts.jobs[0]?.job.id).toBe("t2");
  });

  it("takes k1 and b as inputs", async () => {
    const jobs = [job("t1", "Engineer", "Rust. " + "filler ".repeat(40)), job("t2", "Engineer", "Rust.")];
    const flat = await rankJobs(jobs, variant, { bm25: { master, queryBuilder: "goals", b: 0 } });
    const normalised = await rankJobs(jobs, variant, { bm25: { master, queryBuilder: "goals", b: 1 } });
    // Without length normalisation the two have the same score; with it the short text wins.
    expect(flat.jobs[0]?.lexical?.score).toBeCloseTo(flat.jobs[1]?.lexical?.score ?? Number.NaN, 10);
    expect(normalised.jobs.map((entry) => entry.job.id)).toEqual(["t2", "t1"]);
  });

  it("fails with INVALID_CONFIG for bad parameters or a missing master profile, whatever the stages do", async () => {
    await expect(rankJobs([], variant, { bm25: { master, k1: -1 } })).rejects.toThrowError(JobRadarError);
    await expect(rankJobs([], variant, { bm25: { master, b: 2 } })).rejects.toThrowError(JobRadarError);
    await expect(rankJobs([job("t1", "Cook")], variant, { bm25: {} })).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("can be switched off", async () => {
    const result = await rankJobs([job("t1", "Cook"), job("t2", "Rust")], variant, { bm25: { master }, stages: { bm25: false } });
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["t1", "t2"]);
    expect(result.stages.find((stage) => stage.stage === "bm25")?.ran).toBe(false);
  });
});

describe("rankJobs: the lexical stage on the golden dataset", () => {
  for (const variantId of Object.keys(manifest.lexicalCases).filter((key) => key !== "note")) {
    it(`ranks the listed positives of ${variantId} above the listed hard negatives`, async () => {
      const variantOfProfile = profile.variants.find(({ id }) => id === variantId);
      if (variantOfProfile === undefined) throw new Error(`the profile has no variant ${variantId}`);
      const result = await rankJobs(goldenJobs, variantOfProfile, { stages: { "hard-filters": false }, bm25: { master: profile.master } });
      const rankOf = new Map(result.jobs.map((entry) => [entry.job.id, entry.lexical?.rank ?? Number.NaN]));
      const cases = manifest.lexicalCases[variantId];
      expect(cases?.positives.length).toBeGreaterThan(5);
      for (const positive of cases?.positives ?? []) {
        for (const negative of cases?.negatives ?? []) {
          expect(rankOf.get(positive), `${positive} above ${negative}`).toBeLessThan(rankOf.get(negative) ?? Number.NaN);
        }
      }
    });
  }
});
