import { describe, expect, it } from "vitest";
import { dataQuality, jobSummary, type JobFields } from "@job-radar/core";

function job(nativeId: string, fields: Partial<JobFields> = {}) {
  return jobSummary({ source: "board", nativeId, company: "Acme Robotics", title: "Backend Engineer", url: `https://board.test/${nativeId}`, ...fields });
}

describe("dataQuality", () => {
  const jobs = [
    job("1", { locations: ["Berlin"], postedAt: "2026-01-05" }),
    job("2", { locations: [] }),
    job("3", { locations: ["  "], postedAt: "2026-01-06" }),
    job("4", { locations: ["Hamburg"] }),
  ];

  it("gives the exact share of postings without location, date and text", () => {
    const withText = new Set(["board:1", "board:4"]);
    expect(dataQuality(jobs, (posting) => withText.has(posting.id))).toEqual({ postings: 4, withoutLocation: 0.5, withoutDate: 0.5, withoutText: 0.5 });
  });

  it("does not count text as missing when it is not measured", () => {
    expect(dataQuality(jobs)?.withoutText).toBe("not-measured");
  });

  it("gives no shares for a source without postings", () => {
    expect(dataQuality([])).toBeUndefined();
  });
});
