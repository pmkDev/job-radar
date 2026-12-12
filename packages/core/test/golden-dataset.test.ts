import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  findRegion,
  inRegion,
  labelStoreOn,
  memoryDocumentStore,
  parseCompensation,
  parseLabelDatasetText,
  parseProfileText,
  postingHours,
  postingLanguage,
  postingSeniority,
  RATINGS,
  serializeLabelDataset,
  WORK_MODELS,
  type Label,
  type LabelDataset,
  type Profile,
} from "@job-radar/core";

/** The invented golden dataset: a profile with two role variants, ratings and a note on what they cover. */
const folder = new URL("./fixtures/golden-dataset/", import.meta.url);
const read = (name: string): string => readFileSync(new URL(name, folder), "utf8");

interface Manifest {
  variants: Record<string, { clearPositives: string[]; hardNegatives: string[] }>;
}

const datasetText = read("labels.json");
const dataset: LabelDataset = parseLabelDatasetText(datasetText);
const profile: Profile = parseProfileText(read("profile.json"));
const manifest = JSON.parse(read("manifest.json")) as Manifest;

const variantIds = profile.variants.map((variant) => variant.id);
const postings = [...new Map(dataset.labels.map((label) => [label.snapshot.id, label.snapshot])).values()];
const ratingsOf = (variantId: string): Label[] => dataset.labels.filter((label) => label.variantId === variantId);

describe("golden dataset: invariants of the files", () => {
  it("is the dataset format as the export writes it", () => {
    expect(serializeLabelDataset(dataset)).toBe(datasetText);
    expect(dataset.criteria?.length ?? 0).toBeGreaterThan(0);
  });

  it("loads through the import path and reads back unchanged", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await store.replaceDataset(dataset);
    const stored = await store.dataset();
    expect(stored.criteria).toBe(dataset.criteria);
    expect([...stored.labels].sort(byKey)).toEqual([...dataset.labels].sort(byKey));
  });

  it("holds more than 100 postings, each with a unique id and a text", () => {
    expect(postings.length).toBeGreaterThan(100);
    expect(new Set(postings.map((posting) => posting.id)).size).toBe(postings.length);
    for (const posting of postings) expect(posting.text.trim()).not.toBe("");
  });

  it("gives every label a snapshot that agrees with the other labels of the same posting", () => {
    for (const label of dataset.labels) {
      const same = dataset.labels.filter((other) => other.snapshot.id === label.snapshot.id);
      expect(same.map((other) => other.snapshot)).toEqual(same.map(() => label.snapshot));
    }
  });

  it("rates every posting once for every variant of the invented profile, and for no other", () => {
    expect(variantIds).toHaveLength(2);
    expect(new Set(dataset.labels.map((label) => label.variantId))).toEqual(new Set(variantIds));
    for (const variantId of variantIds) expect(ratingsOf(variantId).map((label) => label.snapshot.id).sort()).toEqual(postings.map((posting) => posting.id).sort());
  });

  it("is not the example profile of the repository", () => {
    const example = parseProfileText(readFileSync(new URL("../../../profile.example.json", import.meta.url), "utf8"));
    expect(profile.profileId).not.toBe(example.profileId);
    expect(variantIds.filter((id) => example.variants.some((variant) => variant.id === id))).toEqual([]);
  });

  it("is invented: placeholder ids, reserved hosts, companies that say so", () => {
    for (const posting of postings) {
      expect(posting.id).toMatch(/^fakeboard:g\d{3}$/);
      expect(posting.url).toMatch(/^https:\/\/fakeboard\.invalid\/g\d{3}$/);
      expect(posting.company).toMatch(/\b(?:Example|Beispiel)\b/);
    }
  });
});

describe("golden dataset: coverage for later tests", () => {
  it.each(variantIds)("rates variant %s with all four values", (variantId) => {
    const ratings = new Set(ratingsOf(variantId).map((label) => label.rating));
    expect([...ratings].sort()).toEqual([...RATINGS]);
  });

  it.each(variantIds)("lists clear positives and at least five hard negatives for variant %s", (variantId) => {
    const listed = manifest.variants[variantId];
    expect(listed).toBeDefined();
    const ratingOf = (postingId: string): number | undefined => ratingsOf(variantId).find((label) => label.snapshot.id === postingId)?.rating;
    expect(listed?.clearPositives.length).toBeGreaterThanOrEqual(5);
    expect(listed?.hardNegatives.length).toBeGreaterThanOrEqual(5);
    for (const id of listed?.clearPositives ?? []) expect(ratingOf(id)).toBe(3);
    for (const id of listed?.hardNegatives ?? []) expect(ratingOf(id)).toBeLessThanOrEqual(1);
  });

  it("lists only variants of the profile", () => {
    expect(Object.keys(manifest.variants).sort()).toEqual([...variantIds].sort());
  });

  it("has postings in English, in German and in a language that cannot be read", () => {
    expect(new Set(postings.map((posting) => postingLanguage(posting.text)))).toEqual(new Set(["de", "en", "unknown"]));
  });

  it("has postings with an unreadable seniority, salary and hours, and readable ones", () => {
    const unknownSeniority = postings.filter((posting) => postingSeniority(posting.title) === "unknown");
    const unknownSalary = postings.filter((posting) => posting.compensation === undefined || parseCompensation(posting.compensation).kind === "unknown");
    const unknownHours = postings.filter((posting) => postingHours(posting.text).kind === "unknown");
    for (const list of [unknownSeniority, unknownSalary, unknownHours]) {
      expect(list.length).toBeGreaterThanOrEqual(5);
      expect(postings.length - list.length).toBeGreaterThanOrEqual(5);
    }
    expect(new Set(postings.map((posting) => postingSeniority(posting.title))).size).toBeGreaterThanOrEqual(5);
  });

  it("mixes work models and regions", () => {
    expect(new Set(postings.map((posting) => posting.workModel))).toEqual(new Set(WORK_MODELS));
    for (const id of ["dach", "germany", "europe", "us", "remote-worldwide"]) {
      const region = findRegion(id);
      expect(region).toBeDefined();
      expect(postings.some((posting) => region !== undefined && inRegion(posting, region))).toBe(true);
    }
    const dach = findRegion("dach");
    expect(postings.some((posting) => dach !== undefined && !inRegion(posting, dach))).toBe(true);
  });
});

function byKey(a: Label, b: Label): number {
  return `${a.variantId}/${a.snapshot.id}`.localeCompare(`${b.variantId}/${b.snapshot.id}`);
}
