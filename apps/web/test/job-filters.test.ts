import { describe, expect, it } from "vitest";
import { activeFilters, clearFilter, DEFAULT_FILTERS, effectiveFilters, filterJobs, filterOptions, type JobFilters } from "../src/job-filters.js";
import { allJobs, jobRow, jobs, NOW } from "./support/job-rows.js";

const everything: JobFilters = { ...DEFAULT_FILTERS, region: "" };

/** The ids of the jobs `filters` leaves, in list order. */
function ids(filters: Partial<JobFilters>, rows = allJobs): string[] {
  return filterJobs(rows, { ...everything, ...filters }, { now: NOW }).map(({ id }) => id);
}

describe("DEFAULT_FILTERS", () => {
  it("starts with DACH or remote and no other restriction", () => {
    expect(DEFAULT_FILTERS).toEqual({
      region: "dach-or-remote",
      workModel: "",
      roles: [],
      text: "",
      department: "",
      employmentType: "",
      maxAgeDays: 0,
      salaryGiven: false,
      sources: [],
    });
    // Berlin, a remote job without a place, Vienna and Zurich; not the American remote job.
    expect(filterJobs(allJobs, DEFAULT_FILTERS, { now: NOW }).map(({ id }) => id)).toEqual(["1", "2", "3", "5"]);
  });
});

describe("filterJobs", () => {
  it("keeps every job when nothing is restricted", () => {
    expect(ids({})).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("filters by region, also for a user's region", () => {
    expect(ids({ region: "us" })).toEqual(["4"]);
    expect(ids({ region: "germany" })).toEqual(["1"]);
    const mine = { id: "vienna-only", label: "Vienna", places: ["vienna"] };
    expect(filterJobs(allJobs, { ...everything, region: "vienna-only" }, { now: NOW, regions: [mine] }).map(({ id }) => id)).toEqual(["3"]);
  });

  it("does not restrict by a region it does not know", () => {
    expect(ids({ region: "atlantis" })).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("filters by work model", () => {
    expect(ids({ workModel: "remote" })).toEqual(["2", "4"]);
    expect(ids({ workModel: "hybrid" })).toEqual(["1", "5"]);
    expect(ids({ workModel: "unknown" })).toEqual([]);
  });

  it("keeps the jobs of any selected role preset", () => {
    expect(ids({ roles: ["backend"] })).toEqual(["1"]);
    expect(ids({ roles: ["frontend", "data"] })).toEqual(["3", "4"]);
    expect(ids({ roles: ["engineering-management", "design"] })).toEqual(["2", "5"]);
  });

  it("does not restrict by role presets it does not know", () => {
    expect(ids({ roles: ["astronaut"] })).toEqual(["1", "2", "3", "4", "5"]);
    expect(ids({ roles: ["astronaut", "backend"] })).toEqual(["1"]);
  });

  it("uses a user's role presets", () => {
    const mine = [{ id: "analysts", label: "Analysts", titlePatterns: ["analyst"], searchTerms: [] }];
    expect(filterJobs(allJobs, { ...everything, roles: ["analysts"] }, { now: NOW, roles: mine }).map(({ id }) => id)).toEqual(["3"]);
  });

  it("finds every word of the text in the title, department or team, ignoring case and accents", () => {
    expect(ids({ text: "engineer" })).toEqual(["1", "5"]);
    expect(ids({ text: "BACK  eng" })).toEqual(["1"]);
    expect(ids({ text: "analytics" })).toEqual(["3"]);
    expect(ids({ text: "billing backend" })).toEqual(["1"]);
    expect(ids({ text: "backend analytics" })).toEqual([]);
    const accented = jobRow({ id: "9", title: "Systemadministrator Zürich" });
    expect(ids({ text: "zurich" }, [accented, jobs.backend])).toEqual(["9"]);
  });

  it("filters by department and employment type", () => {
    expect(ids({ department: "Platform" })).toEqual(["1"]);
    expect(ids({ employmentType: "Part-time" })).toEqual(["2"]);
    expect(ids({ employmentType: "Full-time" })).toEqual(["1", "3"]);
  });

  it.each([
    // now is 2026-12-06, so the oldest date a window admits is 7 days, 30 days or 90 days earlier
    // job 4 has no date and stays in every window, like in the runner's maxAgeDays
    [7, ["1", "4", "5"]],
    [30, ["1", "2", "4", "5"]],
    [90, ["1", "2", "4", "5"]],
    [100, ["1", "2", "3", "4", "5"]],
  ])("keeps the jobs posted within %i days, and the undated ones", (days, expected) => {
    expect(ids({ maxAgeDays: days })).toEqual(expected);
  });

  it("counts the day exactly the window ago as inside", () => {
    const edge = jobRow({ id: "e1", title: "Edge", postedOn: "2026-11-29" });
    const before = jobRow({ id: "e2", title: "Before", postedOn: "2026-11-28" });
    const undated = jobRow({ id: "e3", title: "Undated" });
    expect(ids({ maxAgeDays: 7 }, [edge, before, undated])).toEqual(["e1", "e3"]);
  });

  it("keeps only the jobs that state a salary", () => {
    expect(ids({ salaryGiven: true })).toEqual(["1", "3"]);
  });

  it("filters by source", () => {
    expect(ids({ sources: ["otherboard"] })).toEqual(["2", "5"]);
  });

  it("keeps the jobs of every selected source when several are selected", () => {
    const third = jobRow({ id: "6", title: "Site Reliability Engineer", sourceId: "thirdboard", source: "Third Board" });
    const rows = [...allJobs, third];
    expect(ids({ sources: ["fakeboard", "thirdboard"] }, rows)).toEqual(["1", "3", "4", "6"]);
    expect(ids({ sources: ["otherboard", "thirdboard"] }, rows)).toEqual(["2", "5", "6"]);
    expect(ids({ sources: ["fakeboard", "otherboard", "thirdboard"] }, rows)).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("leaves every source open for an empty selection", () => {
    expect(ids({ sources: [] })).toEqual(ids({}));
  });

  it("combines every filter", () => {
    expect(ids({ region: "dach-or-remote", workModel: "hybrid", roles: ["engineering-management"], sources: ["otherboard"] })).toEqual(["5"]);
    expect(ids({ region: "dach-or-remote", workModel: "hybrid", roles: ["backend"], sources: ["otherboard"] })).toEqual([]);
  });
});

describe("filterOptions", () => {
  it("lists the departments, employment types and sources of the rows, each once and sorted", () => {
    expect(filterOptions(allJobs)).toEqual({
      departments: ["Analytics", "Design", "Platform"],
      employmentTypes: ["Full-time", "Part-time"],
      sources: [
        { id: "fakeboard", label: "Fake Board" },
        { id: "otherboard", label: "Other Board" },
      ],
    });
  });

  it("lists nothing for no rows", () => {
    expect(filterOptions([])).toEqual({ departments: [], employmentTypes: [], sources: [] });
  });
});

describe("effectiveFilters", () => {
  const options = filterOptions(allJobs);

  it("clears a department, employment type or source the jobs do not offer", () => {
    const stored = { ...DEFAULT_FILTERS, department: "Legal", employmentType: "Intern", sources: ["gone"] };
    expect(effectiveFilters(stored, options)).toEqual({ ...DEFAULT_FILTERS, department: "", employmentType: "", sources: [] });
  });

  it("drops only the selected sources the jobs do not offer", () => {
    const stored = { ...DEFAULT_FILTERS, sources: ["gone", "otherboard"] };
    expect(effectiveFilters(stored, options).sources).toEqual(["otherboard"]);
  });

  it("clears a region that is not known and an age that is no window", () => {
    const stored = { ...DEFAULT_FILTERS, region: "atlantis", maxAgeDays: 15 };
    expect(effectiveFilters(stored, options)).toEqual({ ...DEFAULT_FILTERS, region: "", maxAgeDays: 0 });
  });

  it("keeps a region of the user's and an age window", () => {
    const stored = { ...DEFAULT_FILTERS, region: "vienna-only", maxAgeDays: 30 };
    const mine = [{ id: "vienna-only", label: "Vienna", places: ["vienna"] }];
    expect(effectiveFilters(stored, options, mine)).toEqual(stored);
  });

  it("keeps the values the jobs do offer", () => {
    const stored = { ...DEFAULT_FILTERS, department: "Design", employmentType: "Part-time", sources: ["otherboard"], text: "x" };
    expect(effectiveFilters(stored, options)).toEqual(stored);
  });
});

describe("activeFilters and clearFilter", () => {
  it("lists no filter for filters that leave every job open", () => {
    expect(activeFilters(everything)).toEqual([]);
  });

  it("lists the region of the default filters", () => {
    expect(activeFilters(DEFAULT_FILTERS)).toEqual(["region"]);
  });

  it("lists every narrowing filter in the order of the controls, and ignores blank text and roles", () => {
    const all: JobFilters = {
      region: "dach-or-remote",
      workModel: "remote",
      roles: ["backend"],
      text: "  go ",
      department: "Design",
      employmentType: "Full-time",
      maxAgeDays: 30,
      salaryGiven: true,
      sources: ["otherboard", "fakeboard"],
    };
    expect(activeFilters(all)).toEqual(["text", "region", "workModel", "department", "employmentType", "maxAgeDays", "salaryGiven", "sources"]);
    expect(activeFilters({ ...everything, text: "   ", roles: ["backend"] })).toEqual([]);
  });

  it("clears only the named filter, back to its open value", () => {
    const all: JobFilters = {
      region: "dach-or-remote",
      workModel: "remote",
      roles: ["backend"],
      text: "go",
      department: "Design",
      employmentType: "Full-time",
      maxAgeDays: 30,
      salaryGiven: true,
      sources: ["otherboard", "fakeboard"],
    };
    expect(clearFilter(all, "region")).toEqual({ ...all, region: "" });
    expect(clearFilter(all, "workModel")).toEqual({ ...all, workModel: "" });
    expect(clearFilter(all, "text")).toEqual({ ...all, text: "" });
    expect(clearFilter(all, "department")).toEqual({ ...all, department: "" });
    expect(clearFilter(all, "employmentType")).toEqual({ ...all, employmentType: "" });
    expect(clearFilter(all, "maxAgeDays")).toEqual({ ...all, maxAgeDays: 0 });
    expect(clearFilter(all, "salaryGiven")).toEqual({ ...all, salaryGiven: false });
    expect(clearFilter(all, "sources")).toEqual({ ...all, sources: [] });
  });
});
