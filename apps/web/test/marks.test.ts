import { JobRadarError } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { changeMark, markOf, markPosting, NO_MARKS, parseMarks, refreshPostings, serializeMarks, setAppliedOn, unmarkPosting } from "../src/marks.js";
import { jobs } from "./support/job-rows.js";

const TODAY = "2026-12-06";

describe("marking", () => {
  it("starts without marks", () => {
    expect(markOf(NO_MARKS, jobs.backend.id)).toBeUndefined();
  });

  it("marks a posting as interesting and keeps a copy of it", () => {
    const marks = markPosting(NO_MARKS, jobs.backend, "interesting", TODAY);

    expect(markOf(marks, jobs.backend.id)).toEqual({ id: "1", kind: "interesting", posting: jobs.backend });
    expect(markOf(marks, jobs.designer.id)).toBeUndefined();
  });

  it("dates an application with the day it was marked", () => {
    const marks = markPosting(NO_MARKS, jobs.backend, "applied", TODAY);

    expect(markOf(marks, "1")).toMatchObject({ kind: "applied", appliedOn: "2026-12-06" });
  });

  it("lets a posting carry one mark: a new mark replaces the old one and drops the application date", () => {
    const applied = markPosting(NO_MARKS, jobs.backend, "applied", TODAY);
    const hidden = markPosting(applied, jobs.backend, "hidden", "2026-12-07");

    expect(hidden.marks).toHaveLength(1);
    expect(markOf(hidden, "1")).toEqual({ id: "1", kind: "hidden", posting: jobs.backend });
  });

  it("changes the application date of an applied posting and ignores other postings", () => {
    const applied = markPosting(markPosting(NO_MARKS, jobs.backend, "applied", TODAY), jobs.designer, "interesting", TODAY);
    const changed = setAppliedOn(applied, "1", "2026-11-28");

    expect(markOf(changed, "1")?.appliedOn).toBe("2026-11-28");
    expect(setAppliedOn(applied, "2", "2026-11-28")).toBe(applied);
    expect(setAppliedOn(applied, "1", "20266-11-28")).toBe(applied);
    expect(setAppliedOn(applied, "1", "")).toBe(applied);
  });

  it("unmarks a posting and leaves the others alone", () => {
    const marked = markPosting(markPosting(NO_MARKS, jobs.backend, "interesting", TODAY), jobs.designer, "hidden", TODAY);
    const unmarked = unmarkPosting(marked, "1");

    expect(unmarked.marks.map(({ id }) => id)).toEqual(["2"]);
    expect(unmarkPosting(unmarked, "99")).toBe(unmarked);
  });
});

describe("refreshing kept postings", () => {
  it("replaces the kept copy of a posting the source still advertises", () => {
    const marked = markPosting(NO_MARKS, jobs.backend, "interesting", TODAY);
    const retitled = { ...jobs.backend, title: "Staff Backend Engineer" };
    const refreshed = refreshPostings(marked, [retitled, jobs.designer]);

    expect(markOf(refreshed, "1")?.posting).toEqual(retitled);
    expect(refreshed.marks).toHaveLength(1);
  });

  it("sees no change in a posting that was stored and read back", () => {
    const stored = parseMarks(serializeMarks(markPosting(NO_MARKS, jobs.backend, "interesting", TODAY)));

    expect(refreshPostings(stored, [jobs.backend])).toBe(stored);
  });

  it("leaves marks alone, and returns the same object, when nothing changed or the posting is gone", () => {
    const marked = markPosting(NO_MARKS, jobs.backend, "interesting", TODAY);

    expect(refreshPostings(marked, [{ ...jobs.backend }, jobs.designer])).toBe(marked);
    expect(refreshPostings(marked, [jobs.designer])).toBe(marked);
  });
});

describe("changing a mark", () => {
  it("marks, unmarks and re-dates through one entry, as the single functions do", () => {
    const applied = changeMark(NO_MARKS, { type: "mark", posting: jobs.backend, kind: "applied", day: TODAY });
    expect(markOf(applied, "1")).toMatchObject({ kind: "applied", appliedOn: TODAY });

    const redated = changeMark(applied, { type: "appliedOn", id: "1", appliedOn: "2026-11-28" });
    expect(markOf(redated, "1")?.appliedOn).toBe("2026-11-28");

    expect(changeMark(redated, { type: "unmark", id: "1" }).marks).toEqual([]);
  });
});

describe("stored marks", () => {
  const applied = markPosting(markPosting(NO_MARKS, jobs.backend, "applied", TODAY), jobs.frontend, "hidden", TODAY);

  it("are versioned JSON that reads back the same", () => {
    const text = serializeMarks(applied);

    expect(JSON.parse(text)).toMatchObject({ version: 1, marks: [{ id: "1", kind: "applied", appliedOn: "2026-12-06" }, { id: "4", kind: "hidden" }] });
    expect(parseMarks(text)).toEqual(applied);
  });

  it.each([
    ["text that is not JSON", "{"],
    ["a version this app does not know", JSON.stringify({ version: 2, marks: [] })],
    ["no list of marks", JSON.stringify({ version: 1 })],
    ["an unknown kind of mark", JSON.stringify({ version: 1, marks: [{ id: "1", kind: "starred", posting: jobs.backend }] })],
    ["an applied posting without a valid date", JSON.stringify({ version: 1, marks: [{ id: "1", kind: "applied", appliedOn: "2026-13-45", posting: jobs.backend }] })],
    ["a posting without a title", JSON.stringify({ version: 1, marks: [{ id: "1", kind: "hidden", posting: { ...jobs.backend, title: 5 } }] })],
    ["a mark that does not match its posting", JSON.stringify({ version: 1, marks: [{ id: "7", kind: "hidden", posting: jobs.backend }] })],
    ["the same posting twice", JSON.stringify({ version: 1, marks: [{ id: "1", kind: "hidden", posting: jobs.backend }, { id: "1", kind: "interesting", posting: jobs.backend }] })],
  ])("are refused for %s", (_name, text) => {
    expect(() => parseMarks(text)).toThrow(JobRadarError);
  });

  it("lose a link that is not a web address", () => {
    const text = JSON.stringify({ version: 1, marks: [{ id: "1", kind: "hidden", posting: { ...jobs.backend, url: "javascript:alert(1)" } }] });

    expect(parseMarks(text).marks[0]?.posting).toEqual(jobs.backend);
  });
});
