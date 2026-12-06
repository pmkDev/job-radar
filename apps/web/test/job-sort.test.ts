import { describe, expect, it } from "vitest";
import { DEFAULT_SORT, parseSalary, sortJobs, toggleSort, type SortKey, type SortState } from "../src/job-sort.js";
import { allJobs, jobRow } from "./support/job-rows.js";

function order(sort: SortState, rows = allJobs): string[] {
  return sortJobs(rows, sort).map(({ id }) => id);
}

describe("sortJobs", () => {
  it("sorts by the posting date, newest first by default", () => {
    expect(DEFAULT_SORT).toEqual({ key: "posted", direction: "desc" });
    // 5 is from 2026-12-04, 1 from 11-30, 2 from 11-20, 3 from 09-01; 4 has no date and stays last
    expect(order(DEFAULT_SORT)).toEqual(["5", "1", "2", "3", "4"]);
    expect(order({ key: "posted", direction: "asc" })).toEqual(["3", "2", "1", "5", "4"]);
  });

  it("sorts by company, ignoring case, and keeps the list order within a company", () => {
    expect(order({ key: "company", direction: "asc" })).toEqual(["1", "2", "3", "4", "5"]);
    expect(order({ key: "company", direction: "desc" })).toEqual(["5", "3", "4", "1", "2"]);
  });

  it("sorts by title", () => {
    expect(order({ key: "title", direction: "asc" })).toEqual(["1", "3", "5", "2", "4"]);
  });

  it("sorts by the first location and puts jobs without a location last in both directions", () => {
    // Austin, TX (4), Berlin (1), Vienna (3), Zürich (5); job 2 names no place
    expect(order({ key: "locations", direction: "asc" })).toEqual(["4", "1", "3", "5", "2"]);
    expect(order({ key: "locations", direction: "desc" })).toEqual(["5", "3", "1", "4", "2"]);
  });

  it("sorts by work model from remote through hybrid to on-site, with an unstated model last", () => {
    const unstated = jobRow({ id: "6", title: "Unstated" });
    const rows = [...allJobs, unstated];
    expect(order({ key: "workModel", direction: "asc" }, rows)).toEqual(["2", "4", "1", "5", "3", "6"]);
    expect(order({ key: "workModel", direction: "desc" }, rows)).toEqual(["3", "1", "5", "2", "4", "6"]);
  });

  it("sorts by salary as a number, best paid first when descending, and puts jobs without one last", () => {
    // job 1 states 70,000 to 90,000, job 3 states 60k
    expect(order({ key: "compensation", direction: "desc" })).toEqual(["1", "3", "2", "4", "5"]);
    expect(order({ key: "compensation", direction: "asc" })).toEqual(["3", "1", "2", "4", "5"]);
  });

  it("sorts by the source's label", () => {
    expect(order({ key: "source", direction: "asc" })).toEqual(["1", "3", "4", "2", "5"]);
    expect(order({ key: "source", direction: "desc" })).toEqual(["2", "5", "1", "3", "4"]);
  });

  it("leaves the given list untouched", () => {
    const before = allJobs.map(({ id }) => id);
    sortJobs(allJobs, { key: "title", direction: "desc" });
    expect(allJobs.map(({ id }) => id)).toEqual(before);
  });
});

describe("toggleSort", () => {
  it("reverses the direction of the column that is sorted", () => {
    expect(toggleSort({ key: "title", direction: "asc" }, "title")).toEqual({ key: "title", direction: "desc" });
    expect(toggleSort({ key: "title", direction: "desc" }, "title")).toEqual({ key: "title", direction: "asc" });
  });

  it.each<[SortKey, SortState["direction"]]>([
    ["company", "asc"],
    ["title", "asc"],
    ["locations", "asc"],
    ["workModel", "asc"],
    ["source", "asc"],
    ["posted", "desc"],
    ["compensation", "desc"],
  ])("starts a new column %s %s: names A to Z, newest and best paid first", (key, direction) => {
    expect(toggleSort({ key: key === "company" ? "title" : "company", direction: "asc" }, key)).toEqual({ key, direction });
  });
});

describe("parseSalary", () => {
  it.each([
    ["EUR 70,000 - 90,000", 70000],
    ["€60.000 – €80.000", 60000],
    ["60k", 60000],
    ["$120K - $150K", 120000],
    ["CHF 4.5k per month", 4500],
    ["up to 1.2M", 1200000],
    ["70.000,50 €", 70000.5],
    ["55000", 55000],
    ["from 52,5", 52.5],
    ["55-65k", 55000],
    ["55 – 65k EUR", 55000],
    ["50k-65k", 50000],
  ])("reads %j as %d", (text, value) => {
    expect(parseSalary(text)).toBe(value);
  });

  it.each(["", "competitive", "n/a", "attractive package"])("finds no number in %j", (text) => {
    expect(parseSalary(text)).toBeUndefined();
  });
});
