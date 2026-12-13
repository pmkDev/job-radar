import { describe, expect, it } from "vitest";
import { applicationFor, applicationStoreOn, createApplicationWithCv, cvVersionOf, cvVersionStoreOn, linkCvVersion, memoryDocumentStore, parseCvVersionDataset, saveCvVersion, type Application, type CvVersionStore, type StructuredCv } from "@job-radar/core";

/** Invented data only. */
const cv = (changes: Partial<StructuredCv> = {}): StructuredCv => ({
  schemaVersion: 1,
  promptVersion: "cv-generation@1",
  model: "claude-sonnet-5-5",
  language: "en",
  headings: { summary: "Summary", experience: "Experience", skills: "Skills", education: "Education", languages: "Languages" },
  contact: [{ kind: "name", value: "Alex Example" }],
  sections: [
    { kind: "summary", lines: [{ text: "Engineering lead with six years of TypeScript.", factIds: ["pos-lead", "skill-ts"] }] },
    { kind: "experience", lines: [{ text: "Led a team of eight engineers.", factIds: ["pos-lead"] }, { text: "Hired four engineers.", factIds: ["pos-lead"] }] },
  ],
  usage: { inputTokens: 700, outputTokens: 150 },
  ...changes,
});

const snapshot = (id: string) => ({ id, sourceId: "fakeboard", source: "Fakeboard", company: "Brightloom Example GmbH", title: "Fleet Tools Lead", locations: [], workModel: "unknown" as const, remote: false });
const application = (id = "fakeboard:p1"): Application => applicationFor({ snapshot: snapshot(id), text: "Posting text.", appliedOn: "2026-12-10" });

function setup() {
  let counter = 0;
  let clock = Date.UTC(2026, 11, 1);
  const versions = cvVersionStoreOn(memoryDocumentStore(), { newId: () => `cv-${++counter}`, now: () => (clock += 1000) });
  return { versions, applications: applicationStoreOn(memoryDocumentStore()) };
}

describe("the CV version store", () => {
  it("returns a version id, and reading it back gives an equal CV", async () => {
    const { versions } = setup();
    const id = await versions.save({ postingId: "fakeboard:p1", variantId: "lead", cv: cv(), confirmedLines: [{ section: 1, line: 1 }] });
    const version = await versions.get(id);
    expect(version).toMatchObject({ id, postingId: "fakeboard:p1", variantId: "lead", confirmedLines: [{ section: 1, line: 1 }] });
    expect(version?.cv).toEqual(cv());
    await expect(versions.get("cv-unknown")).resolves.toBeUndefined();
  });

  it("keeps several versions of a posting, newest first", async () => {
    const { versions } = setup();
    const first = await versions.save({ postingId: "fakeboard:p1", cv: cv() });
    const second = await versions.save({ postingId: "fakeboard:p1", cv: cv({ model: "claude-haiku-5-5" }) });
    await versions.save({ postingId: "fakeboard:p2", cv: cv() });
    expect((await versions.forPosting("fakeboard:p1")).map((v) => v.id)).toEqual([second, first]);
  });

  it.each<[string, Partial<Parameters<CvVersionStore["save"]>[0]>]>([
    ["a confirmed line that is not in the CV", { confirmedLines: [{ section: 0, line: 3 }] }],
    ["a line confirmed twice", { confirmedLines: [{ section: 0, line: 0 }, { section: 0, line: 0 }] }],
    ["a line without a fact id", { cv: cv({ sections: [{ kind: "summary", lines: [{ text: "x", factIds: [] }] }] }) }],
    ["an empty posting id", { postingId: " " }],
  ])("refuses %s and stores nothing", async (_name, change) => {
    const { versions } = setup();
    await expect(versions.save({ postingId: "fakeboard:p1", cv: cv(), ...change })).rejects.toMatchObject({ code: "INVALID_CV_VERSION" });
    await expect(versions.dataset()).resolves.toEqual({ schemaVersion: 1, versions: [] });
  });
});

describe("linking a version to an application", () => {
  it("is found from the application", async () => {
    const { versions, applications } = setup();
    await applications.create(application());
    const id = await versions.save({ postingId: "fakeboard:p1", cv: cv() });
    const linked = await linkCvVersion(applications, versions, "fakeboard:p1", id);
    expect(linked?.cvVersionId).toBe(id);
    expect((await cvVersionOf(versions, (await applications.get("fakeboard:p1"))!))?.cv).toEqual(cv());
  });

  it("is made at once for a CV saved when the application exists", async () => {
    const { versions, applications } = setup();
    await applications.create(application());
    const id = await saveCvVersion(applications, versions, { postingId: "fakeboard:p1", cv: cv() });
    expect((await applications.get("fakeboard:p1"))?.cvVersionId).toBe(id);
    const later = await saveCvVersion(applications, versions, { postingId: "fakeboard:p1", cv: cv() });
    expect((await applications.get("fakeboard:p1"))?.cvVersionId).toBe(id);
    expect(later).not.toBe(id);
  });

  it("leaves a CV saved before the application unlinked until the application is created, then links the newest", async () => {
    const { versions, applications } = setup();
    await saveCvVersion(applications, versions, { postingId: "fakeboard:p1", cv: cv() });
    const newest = await saveCvVersion(applications, versions, { postingId: "fakeboard:p1", cv: cv({ model: "claude-haiku-5-5" }) });
    await saveCvVersion(applications, versions, { postingId: "fakeboard:p2", cv: cv() });
    const created = await createApplicationWithCv(applications, versions, application());
    expect(created.cvVersionId).toBe(newest);
    expect((await applications.get("fakeboard:p1"))?.cvVersionId).toBe(newest);
    expect((await createApplicationWithCv(applications, versions, application("fakeboard:p3"))).cvVersionId).toBeUndefined();
  });

  it("refuses a version of another posting or a missing one, and changes nothing", async () => {
    const { versions, applications } = setup();
    await applications.create(application());
    const other = await versions.save({ postingId: "fakeboard:p2", cv: cv() });
    await expect(linkCvVersion(applications, versions, "fakeboard:p1", other)).rejects.toMatchObject({ code: "INVALID_CV_VERSION" });
    await expect(linkCvVersion(applications, versions, "fakeboard:p1", "cv-missing")).rejects.toMatchObject({ code: "INVALID_CV_VERSION" });
    expect((await applications.get("fakeboard:p1"))?.cvVersionId).toBeUndefined();
  });
});

describe("the CV version dataset", () => {
  it("rejects a newer schema, an unknown field and a repeated id", async () => {
    const { versions } = setup();
    await versions.save({ postingId: "fakeboard:p1", cv: cv() });
    const { versions: list } = await versions.dataset();
    expect(() => parseCvVersionDataset({ schemaVersion: 2, versions: [] })).toThrow(/newer version/);
    expect(() => parseCvVersionDataset({ schemaVersion: 1, versions: [{ ...list[0], extra: 1 }] })).toThrow(/unknown field/);
    expect(() => parseCvVersionDataset({ schemaVersion: 1, versions: [list[0], list[0]] })).toThrow(/second version/);
  });
});
