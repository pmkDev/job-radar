import { describe, expect, it } from "vitest";
import { isAllowedOrigin, parseAllowedOrigins } from "../src/origins.js";

describe("allowed origins", () => {
  it("allows the Pages app and local development, and nothing else, by default", () => {
    for (const origin of ["https://pmkdev.github.io", "http://localhost:5173", "http://127.0.0.1", "http://localhost"]) expect(isAllowedOrigin(origin)).toBe(true);
    for (const origin of [null, "null", "https://example.com", "http://pmkdev.github.io", "https://pmkdev.github.io.example.com", "http://localhost.example.com"]) expect(isAllowedOrigin(origin)).toBe(false);
  });

  it("allows an extra origin only by its exact text", () => {
    const extra = ["https://jobs.example.invalid", "https://jobs.example.invalid:8443"];
    for (const origin of extra) expect(isAllowedOrigin(origin, extra)).toBe(true);
    for (const origin of ["http://jobs.example.invalid", "https://jobs.example.invalid:9443", "https://sub.jobs.example.invalid", "https://jobs.example.invalid/"]) expect(isAllowedOrigin(origin, extra)).toBe(false);
  });

  it("reads a comma-separated list of exact origins, without repeats", () => {
    expect(parseAllowedOrigins(undefined)).toEqual({ origins: [], invalid: [] });
    expect(parseAllowedOrigins(" , ")).toEqual({ origins: [], invalid: [] });
    expect(parseAllowedOrigins("https://a.example.invalid, https://b.example.invalid:8443,https://a.example.invalid,http://localhost:3000")).toEqual({
      origins: ["https://a.example.invalid", "https://b.example.invalid:8443", "http://localhost:3000"],
      invalid: [],
    });
  });

  it("refuses an entry that is no origin as a browser sends it", () => {
    const bad = [
      "http://jobs.example.invalid",
      "https://jobs.example.invalid/",
      "https://jobs.example.invalid/path",
      "https://*.example.invalid",
      "https://user:pw@jobs.example.invalid",
      "https://JOBS.example.invalid",
      "https://jobs.example.invalid:443",
      "jobs.example.invalid",
      "*",
      "null",
    ];
    const { origins, invalid } = parseAllowedOrigins(bad.join(","));
    expect(origins).toEqual([]);
    expect(invalid).toEqual(bad);
  });
});
