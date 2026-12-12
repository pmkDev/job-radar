import { describe, expect, it } from "vitest";
import {
  LABEL_SCHEMA_VERSION,
  labelStoreOn,
  memoryDocumentStore,
  parseLabel,
  parseLabelDataset,
  type Label,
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
    expect(parseLabelDataset({ schemaVersion: LABEL_SCHEMA_VERSION, labels: [label(), second] }).labels).toEqual([label(), second]);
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
