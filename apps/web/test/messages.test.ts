import { describe, expect, it } from "vitest";
import { en } from "../src/i18n/en.js";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

describe("English messages", () => {
  it.each([
    [0, "oldest cached data from this minute"],
    [5 * MINUTE_MS, "oldest cached data from 5 minutes ago"],
    [59 * MINUTE_MS + 50_000, "oldest cached data from 1 hour ago"],
    [2 * HOUR_MS, "oldest cached data from 2 hours ago"],
    [23 * HOUR_MS + 50 * MINUTE_MS, "oldest cached data from yesterday"],
    [3 * 24 * HOUR_MS, "oldest cached data from 3 days ago"],
  ])("words a cache age of %i ms as %j", (ms, text) => {
    expect(en.cacheAge(ms)).toBe(text);
  });

  it("counts jobs with the right plural", () => {
    expect([en.jobCount(1), en.jobCount(2), en.jobCount(1200)]).toEqual(["1 job", "2 jobs", "1,200 jobs"]);
  });
});
