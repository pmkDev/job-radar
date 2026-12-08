import { describe, expect, it } from "vitest";
import { activeFilters, clearFilter, DEFAULT_FILTERS, effectiveFilters, filterJobs, filterOptions, matchesCompany, suggestCompanies, type JobFilters } from "../src/job-filters.js";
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
      company: "",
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

  it("keeps a company filter, so that the chip stays and removes it even when no loaded job has the company", () => {
    expect(effectiveFilters({ ...DEFAULT_FILTERS, company: "Gone Corp" }, options).company).toBe("Gone Corp");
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
      company: "Acme",
    };
    expect(activeFilters(all)).toEqual(["text", "company", "region", "workModel", "department", "employmentType", "maxAgeDays", "salaryGiven", "sources"]);
    expect(activeFilters({ ...everything, text: "   ", company: "  ", roles: ["backend"] })).toEqual([]);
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
      company: "Acme",
    };
    expect(clearFilter(all, "region")).toEqual({ ...all, region: "" });
    expect(clearFilter(all, "workModel")).toEqual({ ...all, workModel: "" });
    expect(clearFilter(all, "text")).toEqual({ ...all, text: "" });
    expect(clearFilter(all, "company")).toEqual({ ...all, company: "" });
    expect(clearFilter(all, "department")).toEqual({ ...all, department: "" });
    expect(clearFilter(all, "employmentType")).toEqual({ ...all, employmentType: "" });
    expect(clearFilter(all, "maxAgeDays")).toEqual({ ...all, maxAgeDays: 0 });
    expect(clearFilter(all, "salaryGiven")).toEqual({ ...all, salaryGiven: false });
    expect(clearFilter(all, "sources")).toEqual({ ...all, sources: [] });
  });
});

describe("the company filter", () => {
  const rows = [
    jobRow({ id: "a", company: "Acme", title: "A" }),
    jobRow({ id: "b", company: "Acme Inc.", title: "B" }),
    jobRow({ id: "c", company: "Acmesoft", title: "C" }),
    jobRow({ id: "d", company: "ACME", title: "D" }),
    jobRow({ id: "e", company: "Café Müller GmbH", title: "E" }),
    jobRow({ id: "f", company: "Müller", title: "F" }),
    jobRow({ id: "g", company: "Globex", title: "G" }),
  ];

  it("keeps the jobs of one company", () => {
    expect(ids({ company: "Globex" }, rows)).toEqual(["g"]);
    expect(ids({ company: "Initech" }, allJobs)).toEqual(["5"]);
    expect(ids({ company: "Acme Widgets" }, allJobs)).toEqual(["1", "2"]);
  });

  it("keeps every job without a company filter, also for a blank one", () => {
    expect(ids({ company: "" }, rows)).toHaveLength(rows.length);
    expect(ids({ company: "   " }, rows)).toHaveLength(rows.length);
  });

  it("ignores case and accents", () => {
    expect(ids({ company: "acme" }, rows)).toEqual(["a", "b", "d"]);
    expect(ids({ company: "cafe muller" }, rows)).toEqual(["e"]);
    expect(ids({ company: "CAFÉ MÜLLER GMBH" }, rows)).toEqual(["e"]);
  });

  it("matches a name that starts with the other one followed by a space, in either direction", () => {
    // "Acme" finds "Acme Inc." and the other way round, but not "Acmesoft".
    expect(ids({ company: "Acme" }, rows)).toEqual(["a", "b", "d"]);
    expect(ids({ company: "Acme Inc." }, rows)).toEqual(["a", "b", "d"]);
    expect(ids({ company: "Acmesoft" }, rows)).toEqual(["c"]);
  });

  it("does not match a longer word or a name that only contains the other", () => {
    expect(matchesCompany("Acmesoft", "Acme")).toBe(false);
    expect(matchesCompany("Acme", "Acmesoft")).toBe(false);
    expect(matchesCompany("Café Müller GmbH", "Müller")).toBe(false);
    expect(matchesCompany("Big Acme", "Acme")).toBe(false);
  });

  it("combines with the other filters", () => {
    expect(ids({ company: "Globex", workModel: "remote" })).toEqual(["4"]);
    expect(ids({ company: "Globex", sources: ["otherboard"] })).toEqual([]);
  });
});

describe("suggestCompanies", () => {
  const rows = [
    jobRow({ id: "1", company: "Acme Widgets", title: "A" }),
    jobRow({ id: "2", company: "Acme Widgets", title: "B" }),
    jobRow({ id: "3", company: "Globex", title: "C" }),
    jobRow({ id: "4", company: "Globex", title: "D" }),
    jobRow({ id: "5", company: "Globex", title: "E" }),
    jobRow({ id: "6", company: "Acmesoft", title: "F" }),
    jobRow({ id: "7", company: "Zürich Metall", title: "G" }),
    jobRow({ id: "8", company: "ZÜRICH METALL", title: "H" }),
    jobRow({ id: "9", company: "", title: "I" }),
  ];

  it("offers nothing before the user types", () => {
    expect(suggestCompanies(rows, "")).toEqual([]);
    expect(suggestCompanies(rows, "   ")).toEqual([]);
  });

  it("offers the matching companies with their job counts, most jobs first", () => {
    expect(suggestCompanies(rows, "e")).toEqual([
      { name: "Globex", jobs: 3 },
      { name: "Acme Widgets", jobs: 2 },
      { name: "Zürich Metall", jobs: 2 },
      { name: "Acmesoft", jobs: 1 },
    ]);
    expect(suggestCompanies(rows, "acme")).toEqual([
      { name: "Acme Widgets", jobs: 2 },
      { name: "Acmesoft", jobs: 1 },
    ]);
  });

  it("ignores case and accents, and counts spellings that differ only in those as one company", () => {
    expect(suggestCompanies(rows, "zurich")).toEqual([{ name: "Zürich Metall", jobs: 2 }]);
  });

  it("offers nothing for a name no job has", () => {
    expect(suggestCompanies(rows, "umbrella")).toEqual([]);
  });

  it("offers at most eight companies", () => {
    const many = Array.from({ length: 12 }, (_, index) => jobRow({ id: String(index), company: `Firm ${String.fromCharCode(65 + index)}`, title: "T" }));
    expect(suggestCompanies(many, "firm")).toHaveLength(8);
  });
});
