import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CRITERIA_MAX_LENGTH,
  LABEL_SCHEMA_VERSION,
  labelStoreOn,
  memoryDocumentStore,
  parseLabel,
  parseLabelDataset,
  parseLabelDatasetText,
  serializeLabelDataset,
  type Label,
  type LabelDataset,
  type PostingSnapshot,
  type RatingRequest,
} from "@job-radar/core";

/** An invented posting as it was when rated. */
const snapshot = (fields: Partial<PostingSnapshot> = {}): PostingSnapshot => ({
  id: "fakeboard:p1",
  sourceId: "fakeboard",
  source: "Fake Board",
  company: "Acme Widgets",
  title: "Platform Engineer",
  locations: ["Berlin"],
  workModel: "hybrid",
  remote: false,
  postedOn: "2026-11-30",
  url: "https://fakeboard.invalid/p1",
  text: "Build the platform.",
  ...fields,
});

const request = (fields: Partial<RatingRequest> = {}): RatingRequest => ({ variantId: "backend", postingId: "fakeboard:p1", rating: 2, ratedOn: "2026-12-06", snapshot: snapshot(), ...fields });

const label = (fields: Partial<Label> = {}): Label => ({ schemaVersion: LABEL_SCHEMA_VERSION, variantId: "backend", rating: 2, ratedOn: "2026-12-06", snapshot: snapshot(), ...fields });

describe("parseLabel", () => {
  it("reads a label back from its JSON form", () => {
    expect(parseLabel(JSON.parse(JSON.stringify(label())))).toEqual(label());
  });

  it("accepts the rating 0 and the ratings up to 3", () => {
    for (const rating of [0, 1, 2, 3]) expect(parseLabel(label({ rating: rating as 0 })).rating).toBe(rating);
  });

  it("keeps a posting whose source left a field empty", () => {
    const sparse = snapshot({ company: "", department: "", compensation: "" });
    expect(parseLabel(label({ snapshot: sparse })).snapshot).toEqual(sparse);
  });

  it.each([
    ["a rating of 4", { ...label(), rating: 4 }, "label.rating"],
    ["a fractional rating", { ...label(), rating: 1.5 }, "label.rating"],
    ["a rating as text", { ...label(), rating: "2" }, "label.rating"],
    ["no variant", { ...label(), variantId: "" }, "label.variantId"],
    ["an impossible day", { ...label(), ratedOn: "2026-02-30" }, "label.ratedOn"],
    ["an unknown field", { ...label(), note: "x" }, 'unknown field "note"'],
    ["a snapshot without text", { ...label(), snapshot: { ...snapshot(), text: undefined } }, "label.snapshot.text"],
    ["an unknown work model", { ...label(), snapshot: { ...snapshot(), workModel: "anywhere" } }, "label.snapshot.workModel"],
    ["no snapshot", { ...label(), snapshot: undefined }, "label.snapshot"],
    ["a string", "rating", "expected an object"],
    ["null", null, "expected an object"],
  ])("rejects %s with a typed error that names the field", (_name, value, where) => {
    expect(() => parseLabel(value)).toThrowError(expect.objectContaining({ code: "INVALID_LABEL", message: expect.stringContaining(where) }));
  });

  it("refuses a label from a newer schema version and says to update", () => {
    expect(() => parseLabel({ ...label(), schemaVersion: LABEL_SCHEMA_VERSION + 1 })).toThrowError(expect.objectContaining({ code: "INVALID_LABEL", message: expect.stringContaining("update the app") }));
  });
});

describe("parseLabelDataset", () => {
  it("reads a dataset of labels", () => {
    const second = label({ variantId: "data", snapshot: snapshot() });
    expect(parseLabelDataset({ schemaVersion: LABEL_SCHEMA_VERSION, criteria: "", labels: [label(), second] }).labels).toEqual([label(), second]);
  });

  it("names the label at fault", () => {
    expect(() => parseLabelDataset({ schemaVersion: LABEL_SCHEMA_VERSION, labels: [label(), { ...label(), rating: 9 }] })).toThrowError(
      expect.objectContaining({ code: "INVALID_LABEL", message: expect.stringContaining("dataset.labels[1].rating") }),
    );
  });

  it("rejects two labels of one posting for one variant", () => {
    expect(() => parseLabelDataset({ schemaVersion: LABEL_SCHEMA_VERSION, labels: [label(), label({ rating: 3 })] })).toThrowError(expect.objectContaining({ code: "INVALID_LABEL" }));
  });

  it("rejects data that is no dataset", () => {
    expect(() => parseLabelDataset([])).toThrowError(expect.objectContaining({ code: "INVALID_LABEL" }));
    expect(() => parseLabelDataset({ schemaVersion: LABEL_SCHEMA_VERSION })).toThrowError(expect.objectContaining({ code: "INVALID_LABEL" }));
  });
});

describe("the label store on a document store", () => {
  it("holds nothing at first and keeps a rating", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await expect(store.list()).resolves.toEqual([]);
    const saved = await store.rate(request());
    expect(saved).toEqual(label());
    await expect(store.list()).resolves.toEqual([label()]);
  });

  it("rates the same posting separately for each variant", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await store.rate(request({ variantId: "backend", rating: 3 }));
    await store.rate(request({ variantId: "data", rating: 0 }));
    const labels = await store.list();
    expect(labels.map(({ variantId, rating }) => [variantId, rating]).sort()).toEqual([["backend", 3], ["data", 0]]);
  });

  it("changes the rating and the date and keeps the first snapshot", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await store.rate(request());
    const changed = await store.rate(request({ rating: 3, ratedOn: "2026-12-09", snapshot: snapshot({ title: "Renamed", text: "A later text." }) }));
    expect(changed).toMatchObject({ rating: 3, ratedOn: "2026-12-09" });
    expect(changed.snapshot).toEqual(snapshot());
    await expect(store.list()).resolves.toEqual([changed]);
  });

  it("changes a rating without a snapshot but refuses a first rating without one", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await expect(store.rate({ variantId: "backend", postingId: "fakeboard:p1", rating: 1, ratedOn: "2026-12-06" })).rejects.toMatchObject({ code: "INVALID_LABEL" });
    await store.rate(request());
    const changed = await store.rate({ variantId: "backend", postingId: "fakeboard:p1", rating: 0, ratedOn: "2026-12-08" });
    expect(changed).toEqual(label({ rating: 0, ratedOn: "2026-12-08" }));
  });

  it("refuses a snapshot of another posting", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await expect(store.rate(request({ postingId: "fakeboard:p2" }))).rejects.toMatchObject({ code: "INVALID_LABEL" });
    await expect(store.list()).resolves.toEqual([]);
  });

  it("removes a rating and does nothing when there is none", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await store.rate(request());
    await store.rate(request({ variantId: "data" }));
    await store.remove("backend", "fakeboard:p1");
    await store.remove("backend", "fakeboard:p1");
    expect((await store.list()).map(({ variantId }) => variantId)).toEqual(["data"]);
  });

  it("keeps ids with slashes and colons apart", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await store.rate(request({ postingId: "a:b/c", snapshot: snapshot({ id: "a:b/c" }) }));
    await store.rate(request({ postingId: "a:b", snapshot: snapshot({ id: "a:b" }) }));
    await store.remove("backend", "a:b");
    expect((await store.list()).map(({ snapshot: { id } }) => id)).toEqual(["a:b/c"]);
  });

  it("reports a damaged stored label and leaves it untouched", async () => {
    const documents = memoryDocumentStore();
    await documents.put("backend/fakeboard%3Ap1", { ...label(), rating: 7 });
    const store = labelStoreOn(documents);
    await expect(store.list()).rejects.toMatchObject({ code: "INVALID_LABEL" });
    await expect(store.rate(request())).rejects.toMatchObject({ code: "INVALID_LABEL" });
    expect(await documents.get("backend/fakeboard%3Ap1")).toMatchObject({ rating: 7 });
  });

  it("lists the readable labels and reports the damaged one without touching it", async () => {
    const documents = memoryDocumentStore();
    const store = labelStoreOn(documents);
    await store.rate(request({ rating: 2 }));
    await documents.put("backend/fakeboard%3Ap9", { ...label(), rating: 7 });
    const { labels, unreadable } = await store.listReadable();
    expect(labels).toMatchObject([{ rating: 2 }]);
    expect(unreadable).toHaveLength(1);
    expect(unreadable[0]).toContain("fakeboard%3Ap9");
    expect(await documents.get("backend/fakeboard%3Ap9")).toMatchObject({ rating: 7 });
  });

  it("refuses a rating whose snapshot is not valid and stores nothing", async () => {
    const documents = memoryDocumentStore();
    const store = labelStoreOn(documents);
    await expect(store.rate(request({ rating: 5 as 3 }))).rejects.toMatchObject({ code: "INVALID_LABEL" });
    await expect(documents.ids()).resolves.toEqual([]);
  });

  it("applies two quick ratings of one posting one after the other", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await Promise.all([store.rate(request({ rating: 1 })), store.rate(request({ rating: 3 }))]);
    expect((await store.list()).map(({ rating }) => rating)).toEqual([3]);
  });
});

const dataset = (fields: Partial<LabelDataset> = {}): LabelDataset => ({ schemaVersion: LABEL_SCHEMA_VERSION, criteria: "3 = apply today, 0 = no fit", labels: [label()], ...fields });

describe("the dataset file", () => {
  it("writes the schema version, the criteria and the labels, and reads them back", () => {
    const text = serializeLabelDataset(dataset());
    expect(JSON.parse(text)).toEqual({ schemaVersion: LABEL_SCHEMA_VERSION, criteria: "3 = apply today, 0 = no fit", labels: [label()] });
    expect(parseLabelDatasetText(text)).toEqual(dataset());
  });

  it("reads the invented dataset in the fixtures and writes it back unchanged", () => {
    const text = readFileSync(new URL("./fixtures/label-dataset.json", import.meta.url), "utf8");
    const read = parseLabelDatasetText(text);
    expect(read.labels).toHaveLength(2);
    expect(parseLabelDatasetText(serializeLabelDataset(read))).toEqual(read);
  });

  it("reads a file without criteria as one that says nothing about them", () => {
    expect(parseLabelDatasetText(JSON.stringify({ schemaVersion: LABEL_SCHEMA_VERSION, labels: [] }))).not.toHaveProperty("criteria");
  });

  it.each([
    ["text that is no JSON", "{ not json"],
    ["a file of a newer schema version", JSON.stringify({ ...dataset(), schemaVersion: LABEL_SCHEMA_VERSION + 1 })],
    ["a file of an older, unknown schema version", JSON.stringify({ ...dataset(), schemaVersion: 0 })],
    ["a file of another kind", JSON.stringify({ format: "job-radar-export", formatVersion: 1, stores: {} })],
    ["criteria that are no text", JSON.stringify({ ...dataset(), criteria: 7 })],
    ["criteria that are too long", JSON.stringify({ ...dataset(), criteria: "x".repeat(CRITERIA_MAX_LENGTH + 1) })],
  ])("refuses %s with a typed error", (_name, text) => {
    expect(() => parseLabelDatasetText(text)).toThrowError(expect.objectContaining({ code: "INVALID_LABEL" }));
  });

  it("does not write a dataset that is not valid", () => {
    expect(() => serializeLabelDataset(dataset({ criteria: "x".repeat(CRITERIA_MAX_LENGTH + 1) }))).toThrowError(expect.objectContaining({ code: "INVALID_LABEL" }));
  });
});

describe("criteria and dataset in the label store", () => {
  it("keeps the criteria next to the labels and does not count them as a label", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await expect(store.dataset()).resolves.toEqual({ schemaVersion: LABEL_SCHEMA_VERSION, criteria: "", labels: [] });
    await store.setCriteria("Rate by fit of the daily work.");
    await store.rate(request());
    await expect(store.list()).resolves.toEqual([label()]);
    await expect(store.dataset()).resolves.toEqual(dataset({ criteria: "Rate by fit of the daily work." }));
  });

  it("removes the criteria when they are emptied, and refuses a text over the limit", async () => {
    const documents = memoryDocumentStore();
    const store = labelStoreOn(documents);
    await store.setCriteria("Something.");
    await store.setCriteria("");
    await expect(documents.ids()).resolves.toEqual([]);
    await expect(store.setCriteria("x".repeat(CRITERIA_MAX_LENGTH + 1))).rejects.toMatchObject({ code: "INVALID_LABEL" });
  });

  it("replaces labels and criteria with those of a dataset", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await store.rate(request({ variantId: "old" }));
    await store.setCriteria("Old criteria.");
    const incoming = dataset({ labels: [label(), label({ variantId: "data", rating: 1 })] });
    await store.replaceDataset(incoming);
    await expect(store.dataset()).resolves.toEqual(incoming);
  });

  it("keeps the saved criteria when the dataset has none, and replaces them when it has an empty text", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await store.setCriteria("Saved by hand.");
    await store.replaceDataset(parseLabelDatasetText(JSON.stringify({ schemaVersion: LABEL_SCHEMA_VERSION, labels: [label()] })));
    await expect(store.dataset()).resolves.toEqual(dataset({ criteria: "Saved by hand." }));
    await store.replaceDataset(dataset({ criteria: "" }));
    await expect(store.criteria()).resolves.toBe("");
  });

  it("changes nothing when the dataset is not valid", async () => {
    const store = labelStoreOn(memoryDocumentStore());
    await store.rate(request());
    await store.setCriteria("Kept.");
    const before = await store.dataset();
    const broken = { ...dataset(), labels: [label(), label({ rating: 3 })] };
    await expect(store.replaceDataset(broken)).rejects.toMatchObject({ code: "INVALID_LABEL" });
    await expect(store.dataset()).resolves.toEqual(before);
  });

  it("reports damaged stored criteria and leaves them untouched", async () => {
    const documents = memoryDocumentStore();
    await documents.put("criteria", { text: 5 });
    const store = labelStoreOn(documents);
    await expect(store.dataset()).rejects.toMatchObject({ code: "INVALID_LABEL" });
    expect(await documents.get("criteria")).toEqual({ text: 5 });
  });
});
