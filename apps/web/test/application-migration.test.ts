import { applicationFor, applicationStoreOn, memoryDocumentStore, type Application, type ApplicationStore } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { migrateAppliedMarks } from "../src/application-migration.js";
import type { MarkStore } from "../src/marks-store.js";
import { NO_MARKS, parseMarks, serializeMarks, type Mark, type Marks } from "../src/marks.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";

const backend = jobRow({ id: "fakeboard:b1", title: "Backend Engineer", locations: ["Berlin"], workModel: "hybrid", postedOn: "2026-11-30", url: "https://fakeboard.invalid/acme/b1" });
const analyst = jobRow({ id: "fakeboard:a1", company: "Globex", title: "Data Analyst" });
const designer = jobRow({ id: "fakeboard:d1", company: "Initech", title: "Product Designer" });
const tester = jobRow({ id: "fakeboard:t1", company: "Umbrella Ltd", title: "Test Engineer" });

const marksOfAllKinds: Marks = {
  version: 1,
  marks: [
    { id: backend.id, kind: "applied", appliedOn: "2026-11-20", posting: backend },
    { id: analyst.id, kind: "interesting", posting: analyst },
    { id: designer.id, kind: "hidden", posting: designer },
    { id: tester.id, kind: "applied", appliedOn: "2026-12-02", posting: tester },
  ] satisfies Mark[],
};

const newStore = () => applicationStoreOn(memoryDocumentStore());
const byId = async (store: ApplicationStore) => new Map((await store.list()).map((application) => [application.id, application]));

describe("migrating applied marks into applications", () => {
  it("makes an application of each applied mark only, with the mark's date and the kept posting copy and no text", async () => {
    const store = newStore();
    const result = await migrateAppliedMarks(memoryMarkStore(marksOfAllKinds), store);
    const applications = await byId(store);
    expect([...applications.keys()].sort()).toEqual([backend.id, tester.id]);
    const migrated = applications.get(backend.id);
    expect(migrated).toMatchObject({ appliedOn: "2026-11-20", textMissing: true, notes: "" });
    expect(migrated?.events).toEqual([{ kind: "applied", on: "2026-11-20" }]);
    expect(migrated?.snapshot).toMatchObject({ id: backend.id, company: "Acme Widgets", title: "Backend Engineer", locations: ["Berlin"], workModel: "hybrid", postedOn: "2026-11-30", url: "https://fakeboard.invalid/acme/b1", text: "" });
    expect(migrated?.variantId).toBeUndefined();
    expect(applications.get(tester.id)?.appliedOn).toBe("2026-12-02");
    expect(result).toEqual({ created: 2, problems: [] });
  });

  it("leaves the marks as they are", async () => {
    const marks = memoryMarkStore(marksOfAllKinds);
    await migrateAppliedMarks(marks, newStore());
    expect(marks.saved).toEqual(marksOfAllKinds);
  });

  it("creates no duplicate when it runs twice", async () => {
    const store = newStore();
    const marks = memoryMarkStore(marksOfAllKinds);
    await migrateAppliedMarks(marks, store);
    const second = await migrateAppliedMarks(marks, store);
    expect(await store.list()).toHaveLength(2);
    expect(second).toEqual({ created: 0, problems: [] });
  });

  it("keeps an application that already exists for the posting as it is", async () => {
    const store = newStore();
    const existing: Application = {
      ...applicationFor({ snapshot: { ...backend, locations: ["Berlin"] }, text: "Frozen text", variantId: "platform", appliedOn: "2026-11-19" }),
      notes: "Call on Monday",
    };
    await store.create(existing);
    const result = await migrateAppliedMarks(memoryMarkStore(marksOfAllKinds), store);
    expect(await store.get(backend.id)).toEqual(existing);
    expect(await store.list()).toHaveLength(2);
    expect(result.created).toBe(1);
  });

  it("does nothing for marks without an applied one", async () => {
    const store = newStore();
    expect(await migrateAppliedMarks(memoryMarkStore(NO_MARKS), store)).toEqual({ created: 0, problems: [] });
    expect(await store.list()).toEqual([]);
  });

  it("reports unreadable marks and neither creates anything nor overwrites them", async () => {
    const stored = '{"version":2,"marks":[]}';
    let text = stored;
    const marks: MarkStore = {
      async load() {
        return parseMarks(text);
      },
      async save(next) {
        text = serializeMarks(next);
      },
    };
    const store = newStore();
    const result = await migrateAppliedMarks(marks, store);
    expect(result.created).toBe(0);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("Stored marks cannot be read");
    expect(await store.list()).toEqual([]);
    expect(text).toBe(stored);
  });

  it("reports an application that cannot be read, leaves it untouched and still migrates the others", async () => {
    const documents = memoryDocumentStore();
    const store = applicationStoreOn(documents);
    const damaged = { schemaVersion: 1, id: backend.id, nonsense: true };
    await documents.put(encodeURIComponent(backend.id), damaged);
    const result = await migrateAppliedMarks(memoryMarkStore(marksOfAllKinds), store);
    expect(await documents.get(encodeURIComponent(backend.id))).toEqual(damaged);
    expect(result.created).toBe(1);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain(backend.id);
    expect((await store.get(tester.id))?.appliedOn).toBe("2026-12-02");
  });

  it("reports an applied mark whose posting cannot become an application and still migrates the others", async () => {
    const broken = { ...backend, id: "" };
    const marks: Marks = { version: 1, marks: [{ id: "", kind: "applied", appliedOn: "2026-11-20", posting: broken }, marksOfAllKinds.marks[3] as Mark] };
    const store = newStore();
    const result = await migrateAppliedMarks(memoryMarkStore(marks), store);
    expect(result.created).toBe(1);
    expect(result.problems).toHaveLength(1);
    expect((await store.list()).map(({ id }) => id)).toEqual([tester.id]);
  });
});
