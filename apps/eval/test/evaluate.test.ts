import { describe, expect, it } from "vitest";
import { JobRadarError, type Label, type LabelDataset, type Profile, type Rating } from "@job-radar/core";
import { loadDataset } from "../src/dataset-files.js";
import { evaluateDataset } from "../src/evaluate.js";
import { goldenFolder } from "./support.js";

const golden = loadDataset(goldenFolder);
const labelOf = (variantId: string, id: string, title: string, text: string, rating: Rating): Label => ({
  schemaVersion: 1,
  variantId,
  rating,
  ratedOn: "2026-01-01",
  snapshot: { id, sourceId: "fakeboard", source: "Fakeboard", company: "Example GmbH", title, locations: ["Berlin"], workModel: "remote", remote: true, text },
});

/** The first variant of the golden profile, so that the query is real; the postings are invented. */
const variantId = golden.profile.variants[0]?.id ?? "";
const [firstVariant] = golden.profile.variants;
const query = firstVariant?.targetRole ?? "";

describe("evaluateDataset", () => {
  it("ranks the postings of a small dataset and measures the ranking against the ratings", async () => {
    const dataset: LabelDataset = {
      schemaVersion: 1,
      labels: [
        labelOf(variantId, "x1", "Gardener", "Plants and lawns.", 0),
        labelOf(variantId, "x2", query, `${query}. ${query}.`, 3),
        labelOf(variantId, "x3", "Cook", "Soup and bread.", 1),
      ],
    };
    const result = await evaluateDataset(dataset, golden.profile, { stage: "bm25", ks: { recall: 2, precision: 2, ndcg: 2 } });
    expect(result.variants).toHaveLength(1);
    const [variant] = result.variants;
    expect(variant).toMatchObject({ variantId, postings: 3, interesting: 1, clearlyFitting: 1 });
    // The posting with the target role is first. The two others share no term with the query and keep their order,
    // so the posting rated 1 is third: nDCG@2 = 3 / (3 + 1 / log2(3)) against the ideal order 3, 1.
    expect(variant?.metrics).toMatchObject({ recall: 1, precision: 0.5, mrr: 1 });
    expect(variant?.metrics.ndcg).toBeCloseTo(3 / (3 + 1 / Math.log2(3)), 12);
    expect(result.unratedVariants).toEqual(golden.profile.variants.slice(1).map((other) => other.id));
  });

  it("refuses a dataset that rates a variant the profile does not have", async () => {
    const dataset: LabelDataset = { schemaVersion: 1, labels: [labelOf("no-such-variant", "x1", "Cook", "Soup.", 2)] };
    await expect(evaluateDataset(dataset, golden.profile, { stage: "bm25" })).rejects.toThrow(JobRadarError);
  });

  it("measures a variant whose postings are all rated 0 without failing", async () => {
    const dataset: LabelDataset = { schemaVersion: 1, labels: [labelOf(variantId, "x1", "Cook", "Soup.", 0)] };
    const result = await evaluateDataset(dataset, golden.profile, { stage: "bm25" });
    expect(result.variants[0]?.metrics).toEqual({ recall: undefined, precision: 0, ndcg: undefined, mrr: 0 });
    expect(result.variants[0]?.target.met).toBe(false);
  });

  it("does not depend on the profile object being the one that was loaded", async () => {
    const copy: Profile = structuredClone(golden.profile);
    const a = await evaluateDataset(golden.dataset, copy, { stage: "bm25" });
    const b = await evaluateDataset(golden.dataset, golden.profile, { stage: "bm25" });
    expect(a).toEqual(b);
  });
});
