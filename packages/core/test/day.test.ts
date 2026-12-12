import { describe, expect, it } from "vitest";
import { isDay, today } from "../src/index.js";

describe("today", () => {
  it("is the date of the clock in the user's time zone", () => {
    expect(today(new Date(2026, 11, 6, 23, 59).getTime())).toBe("2026-12-06");
    expect(today(new Date(2026, 0, 1, 0, 0).getTime())).toBe("2026-01-01");
  });

  it("pads the year to four digits", () => {
    const early = new Date(2026, 0, 1);
    early.setFullYear(987);

    expect(today(early.getTime())).toBe("0987-01-01");
  });
});

describe("isDay", () => {
  it.each(["2026-12-06", "2028-02-29", "0987-01-01"])("accepts the real day %s", (value) => {
    expect(isDay(value)).toBe(true);
  });

  it.each([
    ["an impossible month", "2026-13-01"],
    ["an impossible day", "2026-02-30"],
    ["a leap day in a common year", "2027-02-29"],
    ["a year with too many digits", "20266-11-28"],
    ["a date with a time", "2026-12-06T10:00:00Z"],
    ["the empty text", ""],
    ["a day without zero padding", "2026-1-5"],
  ])("rejects %s", (_name, value) => {
    expect(isDay(value)).toBe(false);
  });

  it.each([undefined, null, 20261206, {}])("rejects the non-text %j", (value) => {
    expect(isDay(value)).toBe(false);
  });
});
