import type { ProfileVariant } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { DEFAULT_FILTERS, type JobFilters } from "../src/job-filters.js";
import { filtersForVariant } from "../src/variant-filters.js";

const variant = (conditions: ProfileVariant["conditions"], rolePresets: string[] = []): ProfileVariant => ({
  id: "platform",
  label: "Platform",
  targetRole: "Platform Engineer",
  rolePresets,
  skillWeights: [],
  conditions,
  factIds: [],
});

const current: JobFilters = { ...DEFAULT_FILTERS, text: "kafka", company: "Acme Widgets", sources: ["fakeboard"], maxAgeDays: 30 };

describe("the filters a variant presets", () => {
  it("take region, work model and role presets from the variant and leave every other filter alone", () => {
    const next = filtersForVariant(current, variant({ regions: ["europe"], workModels: ["remote"] }, ["backend", "data"]));

    expect(next).toEqual({ ...current, region: "europe", workModel: "remote", roles: ["backend", "data"] });
  });

  it("ignore conditions without a matching filter, such as salary, hours and languages", () => {
    const next = filtersForVariant(current, variant({ regions: ["germany"], minimumSalary: { amount: 90000, currency: "EUR", period: "year" }, hours: { partTime: true }, employmentTypes: ["contract"], languagesOfWork: ["en"] }));

    expect(next).toEqual({ ...current, region: "germany", workModel: "", roles: [] });
  });

  it("use the first region the filters know, and keep the current region when the variant names no known region", () => {
    const inDach = { ...current, region: "dach-or-remote" };
    expect(filtersForVariant(inDach, variant({ regions: ["atlantis", "us", "europe"] })).region).toBe("us");
    expect(filtersForVariant(inDach, variant({ regions: ["atlantis"] })).region).toBe("dach-or-remote");
    expect(filtersForVariant(inDach, variant({})).region).toBe("dach-or-remote");
  });

  it("set a work model only when the variant wants exactly one", () => {
    expect(filtersForVariant(current, variant({ workModels: ["hybrid"] })).workModel).toBe("hybrid");
    expect(filtersForVariant(current, variant({ workModels: ["hybrid", "remote"] })).workModel).toBe("");
  });

  it("drop role presets the filters do not know", () => {
    expect(filtersForVariant(current, variant({}, ["my-own-preset", "backend", "backend"])).roles).toEqual(["backend"]);
  });
});
