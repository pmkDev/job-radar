import { REGIONS } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { markPosting, NO_MARKS } from "../src/marks.js";
import { DEFAULT_FILTERS, filterJobs } from "../src/job-filters.js";
import { sortJobs } from "../src/job-sort.js";
import { MARK_VIEWS, postingsInView, refinePostings, type MarkView } from "../src/mark-views.js";
import type { JobRow, RadarView } from "../src/radar.js";
import { allJobs, jobRow, jobs } from "./support/job-rows.js";
import { sourceLine } from "./support/radar-view.js";

const TODAY = "2026-12-06";

/** An invented posting that its source no longer advertises. */
const closed = jobRow({ id: "9", title: "Support Engineer", sourceId: "fakeboard", source: "Fake Board" });

const radar = (rows = allJobs, states: Record<string, "ok" | "error"> = { fakeboard: "ok", otherboard: "ok" }): RadarView => ({
  rows,
  sources: Object.entries(states).map(([id, state]) => sourceLine(id, state)),
});

/** The backend job is interesting, the designer applied, the analyst hidden, and the closed posting was applied to earlier. */
const marked = markPosting(
  markPosting(markPosting(markPosting(NO_MARKS, jobs.backend, "interesting", TODAY), jobs.designer, "applied", TODAY), jobs.analyst, "hidden", TODAY),
  closed,
  "applied",
  TODAY,
);

const ids = (view: MarkView, radarView = radar()) => postingsInView(radarView, marked, view).map(({ row }) => row.id);

describe("views", () => {
  it("offers open, interesting, applied, hidden and all", () => {
    expect(MARK_VIEWS).toEqual(["open", "interesting", "applied", "hidden", "all"]);
  });

  it("open holds the advertised postings that are neither applied nor hidden, interesting ones included", () => {
    expect(ids("open")).toEqual(["1", "4", "5"]);
  });

  it("open without marks holds every posting", () => {
    expect(postingsInView(radar(), NO_MARKS, "open").map(({ row }) => row.id)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("interesting, applied and hidden hold the postings with that mark", () => {
    expect(ids("interesting")).toEqual(["1"]);
    expect(ids("applied")).toEqual(["2", "9"]);
    expect(ids("hidden")).toEqual(["3"]);
  });

  it("all holds every posting, hidden and no longer advertised ones included", () => {
    expect(ids("all")).toEqual(["1", "2", "3", "4", "5", "9"]);
  });

  it("carries the mark of each posting", () => {
    const applied = postingsInView(radar(), marked, "applied");

    expect(applied.map(({ mark }) => mark?.kind)).toEqual(["applied", "applied"]);
    expect(postingsInView(radar(), marked, "open").map(({ mark }) => mark?.kind)).toEqual(["interesting", undefined, undefined]);
  });
});

describe("postings that are no longer advertised", () => {
  it("stay visible in their view, from the copy kept with the mark, and are shown as gone", () => {
    const [advertised, gone] = postingsInView(radar(), marked, "applied");

    expect(advertised).toMatchObject({ row: jobs.designer, status: "advertised" });
    expect(gone).toMatchObject({ row: closed, status: "gone" });
  });

  it("are not open any more", () => {
    expect(ids("open")).not.toContain("9");
  });

  it("show the posting as the source advertises it while it is still there", () => {
    const retitled = { ...jobs.designer, title: "Senior Product Designer" };
    const [first] = postingsInView(radar([retitled]), marked, "applied");

    expect(first).toMatchObject({ row: retitled, status: "advertised" });
  });

  it("stay unconfirmed while their source did not answer completely", () => {
    for (const state of ["error", "partial", "skipped", "off", "unavailable"] as const) {
      const view: RadarView = { rows: allJobs, sources: [sourceLine("fakeboard", state), sourceLine("otherboard", "ok")] };
      const [, unconfirmed] = postingsInView(view, marked, "applied");

      expect(unconfirmed, state).toMatchObject({ row: closed, status: "unconfirmed" });
    }
  });

  it("stay unconfirmed while their source left jobs out, for example at its page limit", () => {
    const view: RadarView = { rows: allJobs, sources: [sourceLine("fakeboard", "ok", false), sourceLine("otherboard", "ok")] };

    expect(postingsInView(view, marked, "applied")[1]).toMatchObject({ row: closed, status: "unconfirmed" });
  });

  it("are gone only when they lie in the region the jobs were loaded for", () => {
    const dach = REGIONS.find(({ id }) => id === "dach");
    const berlin = { ...closed, id: "10", locations: ["Berlin"] };
    const austin = { ...closed, id: "11", locations: ["Austin, TX"] };
    const both = markPosting(markPosting(NO_MARKS, berlin, "interesting", TODAY), austin, "interesting", TODAY);
    const view: RadarView = { rows: [], sources: [sourceLine("fakeboard", "ok")], ...(dach ? { region: dach } : {}) };

    expect(postingsInView(view, both, "interesting").map(({ row, status }) => [row.id, status])).toEqual([
      ["10", "gone"],
      ["11", "unconfirmed"],
    ]);
  });

  it("stay visible when nothing is advertised at all", () => {
    expect(ids("applied", radar([], { fakeboard: "ok" }))).toEqual(["2", "9"]);
  });
});

describe("views with filters", () => {
  const now = Date.UTC(2026, 11, 6, 12);

  it("narrow and order the postings of the view, no longer advertised ones included, and keep their marks", () => {
    const everyone = { ...DEFAULT_FILTERS, region: "" };
    const refine = (rows: JobRow[], text: string) => sortJobs(filterJobs(rows, { ...everyone, text }, { now }), { key: "title", direction: "asc" });

    const applied = postingsInView(radar(), marked, "applied");

    expect(refinePostings(applied, (rows) => refine(rows, "")).map(({ row }) => row.title)).toEqual(["Product Designer", "Support Engineer"]);
    const narrowed = refinePostings(applied, (rows) => refine(rows, "support"));
    expect(narrowed).toEqual([applied[1]]);
    expect(narrowed[0]).toMatchObject({ status: "gone", mark: { kind: "applied" } });
  });
});
