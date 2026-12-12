import { describe, expect, it } from "vitest";
import {
  APPLICATION_SCHEMA_VERSION,
  applicationFor,
  applicationStoreOn,
  hasProgress,
  JobRadarError,
  memoryDocumentStore,
  parseApplication,
  parseApplicationDataset,
  withAppliedOn,
  type Application,
  type ApplicationDataset,
  type DocumentStore,
  type PostingSnapshot,
} from "@job-radar/core";

/** An invented posting as it was when the user applied. */
const posting: Omit<PostingSnapshot, "text"> = {
  id: "fakeboard:p1",
  sourceId: "fakeboard",
  source: "Fake Board",
  company: "Acme Widgets",
  title: "Platform Engineer",
  locations: ["Berlin"],
  workModel: "hybrid",
  remote: false,
  url: "https://fakeboard.invalid/p1",
};

const application = (fields: Partial<Application> = {}): Application => ({
  ...applicationFor({ snapshot: posting, text: "Build the platform.", variantId: "backend", appliedOn: "2026-12-06" }),
  ...fields,
});

const rejection = (error: unknown) => (error instanceof JobRadarError ? { code: error.code, message: error.message } : error);

describe("applicationFor", () => {
  it("freezes the posting with its text and starts the timeline with the application", () => {
    expect(application()).toEqual({
      schemaVersion: APPLICATION_SCHEMA_VERSION,
      id: "fakeboard:p1",
      variantId: "backend",
      appliedOn: "2026-12-06",
      snapshot: { ...posting, text: "Build the platform." },
      textMissing: false,
      notes: "",
      events: [{ kind: "applied", on: "2026-12-06" }],
    });
  });

  it("says that the text is missing when it could not be loaded", () => {
    const made = applicationFor({ snapshot: posting, text: undefined, appliedOn: "2026-12-06" });
    expect(made.textMissing).toBe(true);
    expect(made.snapshot.text).toBe("");
    expect(made.variantId).toBeUndefined();
  });

  it("does not take the application day on trust", () => {
    expect(() => applicationFor({ snapshot: posting, text: "x", appliedOn: "2026-02-30" })).toThrow(/appliedOn/);
  });
});

describe("parseApplication", () => {
  it("reads an application back from its JSON form", () => {
    const full = application({ notes: "Call on Monday", cvVersionId: "cv-3", events: [{ kind: "applied", on: "2026-12-06" }, { kind: "invitation", on: "2026-12-10" }] });
    expect(parseApplication(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it.each([
    ["not an object", "text", "application: expected an object"],
    ["an unknown field", { ...application(), mail: "x" }, 'unknown field "mail"'],
    ["a missing schema version", { ...application(), schemaVersion: undefined }, "application.schemaVersion"],
    ["no id", { ...application(), id: "" }, "application.id"],
    ["an impossible day", { ...application(), appliedOn: "2026-13-01" }, "application.appliedOn"],
    ["no notes field", { ...application(), notes: undefined }, "application.notes"],
    ["text missing as text", { ...application(), textMissing: "yes" }, "application.textMissing"],
    ["text missing but a text", { ...application(), textMissing: true }, "application.textMissing"],
    ["a broken snapshot", { ...application(), snapshot: { ...posting, text: "x", workModel: "anywhere" } }, "application.snapshot.workModel"],
    ["no events", { ...application(), events: [] }, "application.events"],
    ["events that do not start with the application", { ...application(), events: [{ kind: "rejection", on: "2026-12-06" }] }, "application.events[0].kind"],
    ["a first event on another day", { ...application(), events: [{ kind: "applied", on: "2026-12-07" }] }, "application.events[0].on"],
    ["an unknown event", { ...application(), events: [{ kind: "applied", on: "2026-12-06" }, { kind: "ghosted", on: "2026-12-07" }] }, "application.events[1].kind"],
    ["an event with a stray field", { ...application(), events: [{ kind: "applied", on: "2026-12-06", mail: "x" }] }, 'unknown field "mail"'],
    ["a variant that is no text", { ...application(), variantId: 4 }, "application.variantId"],
  ])("rejects %s", (_name, value, where) => {
    let thrown: unknown;
    try {
      parseApplication(value);
    } catch (error) {
      thrown = error;
    }
    expect(rejection(thrown)).toMatchObject({ code: "INVALID_APPLICATION", message: expect.stringContaining(where) });
  });

  it("rejects an application of a newer version with the advice to update", () => {
    expect(() => parseApplication({ ...application(), schemaVersion: APPLICATION_SCHEMA_VERSION + 1 })).toThrow(/newer version.*update the app/);
  });
});

describe("parseApplicationDataset", () => {
  const dataset = (applications: unknown): unknown => ({ schemaVersion: APPLICATION_SCHEMA_VERSION, applications });

  it("reads a dataset and an empty one", () => {
    expect(parseApplicationDataset(dataset([application()])).applications).toEqual([application()]);
    expect(parseApplicationDataset(dataset([])).applications).toEqual([]);
  });

  it("rejects a newer dataset, a missing list and two applications with one id", () => {
    expect(() => parseApplicationDataset({ schemaVersion: 2, applications: [] })).toThrow(/newer version/);
    expect(() => parseApplicationDataset({ schemaVersion: 1 })).toThrow(/dataset\.applications/);
    expect(() => parseApplicationDataset(dataset([application(), application()]))).toThrow(/second application with id fakeboard:p1/);
  });

  it("names the application at fault", () => {
    expect(() => parseApplicationDataset(dataset([application(), { ...application({ id: "other" }), appliedOn: "x" }]))).toThrow(/dataset\.applications\[1\]\.appliedOn/);
  });
});

describe("hasProgress", () => {
  it("is false for an application that only says applied", () => {
    expect(hasProgress(application())).toBe(false);
  });

  it("is true once an event follows or notes are written", () => {
    expect(hasProgress(application({ events: [{ kind: "applied", on: "2026-12-06" }, { kind: "acknowledged", on: "2026-12-07" }] }))).toBe(true);
    expect(hasProgress(application({ notes: "Spoke to the recruiter" }))).toBe(true);
    expect(hasProgress(application({ notes: "  \n" }))).toBe(false);
  });
});

describe("withAppliedOn", () => {
  it("moves the date and the first event, not the later ones", () => {
    const moved = withAppliedOn(application({ events: [{ kind: "applied", on: "2026-12-06" }, { kind: "invitation", on: "2026-12-10" }] }), "2026-12-04");
    expect(moved.appliedOn).toBe("2026-12-04");
    expect(moved.events).toEqual([{ kind: "applied", on: "2026-12-04" }, { kind: "invitation", on: "2026-12-10" }]);
  });
});

describe("application store", () => {
  const empty = () => applicationStoreOn(memoryDocumentStore());

  it("keeps an application with its posting text", async () => {
    const store = empty();
    await store.create(application());
    expect(await store.get("fakeboard:p1")).toEqual(application());
    expect(await store.list()).toEqual([application()]);
  });

  it("returns nothing for an unknown application", async () => {
    expect(await empty().get("nope")).toBeUndefined();
  });

  it("keeps the stored application when one is created again", async () => {
    const store = empty();
    await store.create(application({ notes: "first" }));
    const again = await store.create(application({ notes: "second" }));
    expect(again.notes).toBe("first");
    expect((await store.list()).map(({ notes }) => notes)).toEqual(["first"]);
  });

  it("refuses to store an invalid application", async () => {
    const store = empty();
    await expect(store.create({ ...application(), appliedOn: "soon" })).rejects.toMatchObject({ code: "INVALID_APPLICATION" });
    expect(await store.list()).toEqual([]);
  });

  it("changes an application and does nothing for an unknown one", async () => {
    const store = empty();
    await store.create(application());
    const changed = await store.update("fakeboard:p1", (current) => ({ ...current, notes: "Asked about the team" }));
    expect(changed?.notes).toBe("Asked about the team");
    expect((await store.get("fakeboard:p1"))?.notes).toBe("Asked about the team");
    expect(await store.update("nope", (current) => current)).toBeUndefined();
  });

  it("rejects a change that makes the application invalid or renames it, and keeps the stored one", async () => {
    const store = empty();
    await store.create(application());
    await expect(store.update("fakeboard:p1", (current) => ({ ...current, appliedOn: "never" }))).rejects.toMatchObject({ code: "INVALID_APPLICATION" });
    await expect(store.update("fakeboard:p1", (current) => ({ ...current, id: "other" }))).rejects.toMatchObject({ code: "INVALID_APPLICATION" });
    expect(await store.get("fakeboard:p1")).toEqual(application());
  });

  it("removes an application", async () => {
    const store = empty();
    await store.create(application());
    await store.remove("fakeboard:p1");
    await store.remove("fakeboard:p1");
    expect(await store.list()).toEqual([]);
  });

  it("keeps ids with slashes and colons apart", async () => {
    const store = empty();
    await store.create(application({ id: "a/b" }));
    await store.create(application({ id: "a%2Fb" }));
    expect((await store.list()).map(({ id }) => id).sort()).toEqual(["a%2Fb", "a/b"]);
  });

  it("exports and replaces the applications as a dataset", async () => {
    const source = empty();
    await source.create(application());
    await source.create(application({ id: "fakeboard:p2" }));
    const dataset: ApplicationDataset = await source.dataset();
    const target = empty();
    await target.create(application({ id: "old" }));
    await target.replaceDataset(dataset);
    expect((await target.list()).map(({ id }) => id).sort()).toEqual(["fakeboard:p1", "fakeboard:p2"]);
  });

  it("changes nothing when the dataset is invalid", async () => {
    const store = empty();
    await store.create(application());
    await expect(store.replaceDataset({ schemaVersion: 1, applications: [{ ...application(), appliedOn: "x" }] })).rejects.toMatchObject({ code: "INVALID_APPLICATION" });
    expect(await store.list()).toEqual([application()]);
  });

  it("reports a stored value it cannot read and leaves it as it is", async () => {
    const documents: DocumentStore = memoryDocumentStore();
    await documents.put("broken", { schemaVersion: 1, id: "broken" });
    const store = applicationStoreOn(documents);
    await expect(store.list()).rejects.toMatchObject({ code: "INVALID_APPLICATION", message: expect.stringContaining("left untouched") });
    await expect(store.get("broken")).rejects.toMatchObject({ code: "INVALID_APPLICATION" });
    expect(await documents.get("broken")).toEqual({ schemaVersion: 1, id: "broken" });
  });
});
