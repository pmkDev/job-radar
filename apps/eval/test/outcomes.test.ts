import { describe, expect, it } from "vitest";
import { OUTCOME_CLASSES, type OutcomeDataset, type OutcomeEntry } from "@job-radar/core";
import { loadDataset } from "../src/dataset-files.js";
import { evaluateOutcomes, MIN_OUTCOME_SAMPLE } from "../src/outcomes.js";
import { formatOutcomeReport } from "../src/outcomes-report.js";
import { goldenFolder } from "./support.js";

const golden = loadDataset(goldenFolder);
const [variant] = golden.profile.variants;
const variantId = variant?.id ?? "";
const query = variant?.targetRole ?? "";

const entry = (id: string, title: string, text: string, outcome: OutcomeEntry["outcome"], forVariant = variantId): OutcomeEntry => ({
  variantId: forVariant,
  outcome,
  snapshot: { id, sourceId: "fakeboard", source: "Fakeboard", company: "Example GmbH", title, locations: ["Berlin"], workModel: "remote", remote: true, text },
});

const dataset = (...outcomes: OutcomeEntry[]): OutcomeDataset => ({ schemaVersion: 1, outcomes });

describe("evaluateOutcomes", () => {
  it("scores the place of each posting in the ranking of its variant's postings, per stage and outcome class", async () => {
    const report = await evaluateOutcomes(
      dataset(
        entry("x1", "Gardener", "Plants and lawns.", "no-answer"),
        entry("x2", query, `${query}. ${query}.`, "invited"),
        entry("x3", "Cook", "Soup and bread.", "rejected"),
      ),
      golden.profile,
    );
    expect(report.sample).toBe(3);
    expect(report.stages.map((stage) => stage.stage)).toEqual(["bm25", "dense", "fused"]);
    const bm25 = report.stages[0];
    // The invited posting is first of three: place 1.0. The two others share no term with the query and keep their order.
    expect(bm25?.classes.invited).toEqual({ n: 1, meanPlace: 1 });
    expect(bm25?.classes["no-answer"]).toEqual({ n: 1, meanPlace: 0.5 });
    expect(bm25?.classes.rejected).toEqual({ n: 1, meanPlace: 0 });
    expect(bm25?.classes.offer).toEqual({ n: 0, meanPlace: undefined });
  });

  it("measures how often a posting with an offer or an invitation is placed above one with a rejection or no answer", async () => {
    const report = await evaluateOutcomes(
      dataset(
        entry("x1", "Gardener", "Plants and lawns.", "rejected"),
        entry("x2", query, `${query}. ${query}.`, "offer"),
        entry("x3", "Cook", "Soup and bread.", "invited"),
        entry("x4", "Baker", "Bread.", "no-answer"),
      ),
      golden.profile,
    );
    // Pairs: (offer, rejected), (offer, no-answer), (invited, rejected), (invited, no-answer). The offer is first, so it wins both;
    // "Cook" (order of the file after x2) is below the rejected "Gardener" (earlier in the file) and above "Baker".
    expect(report.stages[0]?.separation).toEqual({ pairs: 4, wins: 3, share: 0.75 });
  });

  it("ranks each variant on its own postings and pools the classes over the variants", async () => {
    const other = golden.profile.variants[1]?.id ?? "";
    const report = await evaluateOutcomes(
      dataset(
        entry("a1", query, `${query}.`, "invited"),
        entry("a2", "Gardener", "Plants.", "rejected"),
        entry("b1", "Gardener", "Plants.", "rejected", other),
        entry("b2", golden.profile.variants[1]?.targetRole ?? "", `${golden.profile.variants[1]?.targetRole ?? ""}.`, "invited", other),
      ),
      golden.profile,
    );
    expect(report.sample).toBe(4);
    expect(report.variants).toEqual([
      { variantId, n: 2, scored: true },
      { variantId: other, n: 2, scored: true },
    ]);
    expect(report.stages[0]?.classes.invited).toEqual({ n: 2, meanPlace: 1 });
    expect(report.stages[0]?.classes.rejected).toEqual({ n: 2, meanPlace: 0 });
  });

  it("does not score a variant with a single outcome, but says so", async () => {
    const report = await evaluateOutcomes(dataset(entry("a1", query, query, "invited"), entry("a2", "Cook", "Soup.", "rejected"), entry("c1", query, query, "offer", golden.profile.variants[1]?.id ?? "")), golden.profile);
    expect(report.sample).toBe(2);
    expect(report.variants.map(({ variantId: id, scored }) => [id, scored])).toEqual([[variantId, true], [golden.profile.variants[1]?.id, false]]);
  });

  it("counts the postings without a text, which a ranking cannot place by content", async () => {
    const report = await evaluateOutcomes(dataset(entry("a1", query, "", "invited"), entry("a2", "Cook", "Soup.", "rejected")), golden.profile);
    expect(report.withoutText).toBe(1);
  });

  it("rejects an outcome of a variant the profile does not have", async () => {
    await expect(evaluateOutcomes(dataset(entry("a1", query, query, "invited", "no-such-variant")), golden.profile)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
  });

  it("reports an empty history without failing", async () => {
    const report = await evaluateOutcomes(dataset(), golden.profile);
    expect(report.sample).toBe(0);
    expect(report.stages[0]?.separation).toEqual({ pairs: 0, wins: 0, share: undefined });
  });
});

describe("formatOutcomeReport", () => {
  it("shows the sample size, the class sizes and the place of each class per stage", async () => {
    const report = await evaluateOutcomes(
      dataset(entry("x1", "Gardener", "Plants and lawns.", "no-answer"), entry("x2", query, `${query}. ${query}.`, "invited"), entry("x3", "Cook", "Soup and bread.", "rejected")),
      golden.profile,
    );
    const text = formatOutcomeReport(report);
    expect(text).toContain("Outcomes: 3 applications with an outcome");
    for (const outcome of OUTCOME_CLASSES) expect(text).toContain(outcome === "no-answer" ? "no answer" : outcome);
    expect(text).toMatch(/class\s+n\s+BM25\s+dense\s+fused/);
    expect(text).toMatch(/invited\s+1\s+1\.00/);
    expect(text).toMatch(/offer\s+0\s+n\/a/);
    expect(text).toContain(`below ${MIN_OUTCOME_SAMPLE}`);
  });

  it("leaves the small-sample warning out of a report with enough applications", async () => {
    const many = Array.from({ length: MIN_OUTCOME_SAMPLE }, (_, index) => entry(`p${index}`, index % 2 === 0 ? query : "Cook", `text ${index}`, index % 2 === 0 ? "invited" : "rejected"));
    const text = formatOutcomeReport(await evaluateOutcomes(dataset(...many), golden.profile));
    expect(text).not.toContain("below");
  });

  it("states that a reality check says how the scores relate to the outcomes, not that they cause them", async () => {
    const text = formatOutcomeReport(await evaluateOutcomes(dataset(entry("x1", query, query, "invited"), entry("x2", "Cook", "Soup.", "rejected")), golden.profile));
    expect(text).toContain("1.00 = the top of the ranking, 0.00 = the bottom");
    expect(text).toContain("reranked stage is not measured");
  });
});
