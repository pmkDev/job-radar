import { JobRadarError } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { artifactMarkStore } from "../src/artifact-mark-store.js";
import { markOf, markPosting, NO_MARKS, unmarkPosting, type Marks } from "../src/marks.js";
import { fakeDb } from "./support/fake-artifact.js";
import { jobRow, jobs } from "./support/job-rows.js";

const VIEWER = "viewer-a1";

describe("marks in the artifact's database", () => {
  it("starts without marks", async () => {
    await expect(artifactMarkStore(fakeDb(), VIEWER).load()).resolves.toEqual(NO_MARKS);
  });

  it("keeps marks across reloads, in the viewer's private subtree", async () => {
    const db = fakeDb();
    const marks = markPosting(markPosting(NO_MARKS, jobs.backend, "applied", "2026-12-06"), jobs.frontend, "hidden", "2026-12-06");
    await artifactMarkStore(db, VIEWER).save(marks);

    const reloaded = await artifactMarkStore(db, VIEWER).load();
    expect(markOf(reloaded, "1")).toEqual({ id: "1", kind: "applied", appliedOn: "2026-12-06", posting: jobs.backend });
    expect(markOf(reloaded, jobs.frontend.id)).toMatchObject({ kind: "hidden", posting: jobs.frontend });
    expect([...db.documents.keys()].every((path) => path.startsWith(`data/users/${VIEWER}/`))).toBe(true);
    // Another viewer of the same artifact has marks of their own.
    await expect(artifactMarkStore(db, "viewer-b2").load()).resolves.toEqual(NO_MARKS);
  });

  it("writes only what changed and deletes removed marks", async () => {
    const db = fakeDb();
    const store = artifactMarkStore(db, VIEWER);
    const first = markPosting(markPosting(NO_MARKS, jobs.backend, "interesting", "2026-12-06"), jobs.frontend, "interesting", "2026-12-06");
    await store.save(first);
    const before = db.writes;

    await store.save(unmarkPosting(markPosting(first, jobs.backend, "applied", "2026-12-07"), jobs.frontend.id));

    expect(db.writes - before).toBe(2);
    const reloaded = await artifactMarkStore(db, VIEWER).load();
    expect(reloaded.marks.map(({ id, kind }) => [id, kind])).toEqual([["1", "applied"]]);
  });

  it("stores postings whose ids hold characters a document id cannot, and keeps similar ids apart", async () => {
    const db = fakeDb();
    const ids = ["ba:10000-1234/5", "ba:10000-1234+2f5", "lever:a b?c", "workable:Ünïcode", `ashby:${"x".repeat(300)}`];
    const marks = ids.reduce<Marks>((current, id) => markPosting(current, jobRow({ id, title: `Job ${id.slice(0, 20)}` }), "interesting", "2026-12-06"), NO_MARKS);
    await artifactMarkStore(db, VIEWER).save(marks);

    const reloaded = await artifactMarkStore(db, VIEWER).load();
    expect(reloaded.marks.map(({ id }) => id).sort()).toEqual([...ids].sort());
  });

  it("reads more marks than one query returns", async () => {
    const db = fakeDb();
    const many = Array.from({ length: 1203 }, (_, index) => jobRow({ id: `fakeboard:${String(index).padStart(5, "0")}`, title: "Engineer" }));
    const marks = many.reduce<Marks>((current, row) => markPosting(current, row, "hidden", "2026-12-06"), NO_MARKS);
    await artifactMarkStore(db, VIEWER).save(marks);

    const reloaded = await artifactMarkStore(db, VIEWER).load();
    expect(reloaded.marks).toHaveLength(1203);
  });

  it("refuses marks it cannot read, so that they are never overwritten by accident", async () => {
    const db = fakeDb();
    db.documents.set(`data/users/${VIEWER}/job-radar/marks/x`, { id: "x", kind: "loved", posting: jobs.backend });

    await expect(artifactMarkStore(db, VIEWER).load()).rejects.toBeInstanceOf(JobRadarError);
  });

  it("fails with a JobRadarError when the store is unavailable", async () => {
    const db = fakeDb();
    db.fail = "unavailable";
    const store = artifactMarkStore(db, VIEWER);

    await expect(store.load()).rejects.toMatchObject({ code: "NETWORK", message: "Marks cannot be read in the artifact's storage (unavailable)" });
    await expect(store.save(markPosting(NO_MARKS, jobs.backend, "hidden", "2026-12-06"))).rejects.toBeInstanceOf(JobRadarError);
  });
});
