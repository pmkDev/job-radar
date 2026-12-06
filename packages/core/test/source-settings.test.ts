import { describe, expect, it } from "vitest";
import { parseSourceSettings } from "@job-radar/core";

describe("parseSourceSettings", () => {
  it("reads the settings of each source", () => {
    const input = { ba: { maxAgeDays: 14 }, arbeitnow: { maxPages: 5, maxAgeDays: 0 }, jobicy: {} };

    expect(parseSourceSettings(input)).toEqual({ ba: { maxAgeDays: 14 }, arbeitnow: { maxPages: 5, maxAgeDays: 0 }, jobicy: {} });
  });

  it.each([
    ["a list", [], "expected an object"],
    ["a source that is no object", { ba: 14 }, '"ba" is not an object'],
    ["an unknown setting", { ba: { region: "dach" } }, 'unknown setting "region"'],
    ["a page limit of 0", { ba: { maxPages: 0 } }, "maxPages must be a whole number of at least 1, got 0"],
    ["a fraction", { ba: { maxAgeDays: 1.5 } }, "maxAgeDays must be a whole number of at least 0, got 1.5"],
    ["a number as text", { ba: { maxAgeDays: "14" } }, 'got "14"'],
    ["a negative age", { ba: { maxAgeDays: -1 } }, "got -1"],
  ])("rejects %s", (_case, input, detail) => {
    expect(() => parseSourceSettings(input)).toThrow(expect.objectContaining({ code: "INVALID_CONFIG", message: expect.stringContaining(detail) }));
  });
});

describe("parseSourceSettings with odd ids", () => {
  it("keeps an id such as __proto__ as a plain key", () => {
    const parsed = parseSourceSettings(JSON.parse('{"__proto__": {"maxPages": 2}}'));
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.keys(parsed)).toEqual(["__proto__"]);
  });
});
