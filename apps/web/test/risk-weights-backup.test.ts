import { RISK_WEIGHTS } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { DEFAULT_RISK_WEIGHTS, isDefaultRiskWeights, loadRiskWeights, RISK_WEIGHTS_STORAGE_KEY, saveRiskWeights, weightOf, withWeight } from "../src/risk-weights-store.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 12, 12);
const browser = (values: Record<string, string> = {}) => {
  const storage = memoryStorage(values);
  return { storage, stores: webLocalDataStores({ storage, markStore: memoryMarkStore() }) };
};
const file = (section: unknown, formatVersion = 1) => JSON.stringify({ format: "job-radar-export", formatVersion, exportedAt: "2026-12-12T12:00:00.000Z", stores: { "risk-weights": section } });
const edited = withWeight(withWeight(DEFAULT_RISK_WEIGHTS, "under-50", "legal.customers", 25), "50-250", "funding.strained", 0);

describe("the risk weights in the storage", () => {
  it("are the defaults until one is saved, and come back as saved", () => {
    const { storage } = browser();
    expect(loadRiskWeights(storage)).toEqual({ table: RISK_WEIGHTS });
    saveRiskWeights(storage, edited);
    expect(loadRiskWeights(storage)).toEqual({ table: edited });
    expect(isDefaultRiskWeights(edited)).toBe(false);
    expect(isDefaultRiskWeights(DEFAULT_RISK_WEIGHTS)).toBe(true);
  });

  it("keep the unknown row equal to the class 50 to 250 when that class is edited", () => {
    expect(edited.find((row) => row.size === "unknown")?.weights["funding.strained"]).toBe(0);
    expect(edited.find((row) => row.size === "under-50")?.weights["funding.strained"]).toBe(15);
  });

  it("fall back to the defaults for a stored text that cannot be used, and say why", () => {
    expect(loadRiskWeights(browser({ [RISK_WEIGHTS_STORAGE_KEY]: "{not json" }).storage)).toMatchObject({ table: RISK_WEIGHTS, problem: expect.stringMatching(/not valid JSON/) });
    const tooBig = JSON.stringify(withWeight(DEFAULT_RISK_WEIGHTS, "under-50", "rating.low", 31));
    expect(loadRiskWeights(browser({ [RISK_WEIGHTS_STORAGE_KEY]: tooBig }).storage)).toMatchObject({ table: RISK_WEIGHTS, problem: expect.stringMatching(/under-50\.rating\.low/) });
  });

  it("refuse to save a table that does not pass the check, or without browser storage", () => {
    const { storage } = browser();
    expect(() => saveRiskWeights(storage, withWeight(DEFAULT_RISK_WEIGHTS, "over-1000", "rating.low", -1))).toThrow(/Invalid risk weights/);
    expect(storage.values.has(RISK_WEIGHTS_STORAGE_KEY)).toBe(false);
    expect(() => saveRiskWeights(undefined, edited)).toThrow(/cannot be saved/);
  });
});

describe("a typed weight", () => {
  it("is a whole number of points from 0 to the cap", () => {
    expect(weightOf("12")).toEqual({ weight: 12 });
    expect(weightOf(" 0 ")).toEqual({ weight: 0 });
    expect(weightOf("30")).toEqual({ weight: 30 });
  });

  it("is refused with its reason when it is no number, negative, fractional or above the cap", () => {
    expect(weightOf("")).toEqual({ problem: "not-a-number" });
    expect(weightOf("abc")).toEqual({ problem: "not-a-number" });
    expect(weightOf("1,5")).toEqual({ problem: "not-a-number" });
    expect(weightOf("-3")).toEqual({ problem: "negative" });
    expect(weightOf("2.5")).toEqual({ problem: "fraction" });
    expect(weightOf("31")).toEqual({ problem: "too-large" });
    expect(weightOf("1e999")).toEqual({ problem: "too-large" });
  });
});

describe("the risk weights in the backup", () => {
  it("survive an export and import round trip", async () => {
    const source = browser();
    saveRiskWeights(source.storage, edited);
    const text = await exportLocalData(source.stores, NOW);
    expect(JSON.parse(text).stores["risk-weights"]).toEqual(edited);

    const target = browser();
    const result = await importLocalData(target.stores, text);
    expect(result.restored).toContain("risk-weights");
    expect(loadRiskWeights(target.storage)).toEqual({ table: edited });
  });

  it("leave no section in the file while the defaults apply", async () => {
    const text = await exportLocalData(browser().stores, NOW);
    expect(JSON.parse(text).stores["risk-weights"]).toBeUndefined();
  });

  it("are checked before anything is replaced: a weight above the cap rejects the file", async () => {
    const target = browser();
    saveRiskWeights(target.storage, edited);
    await expect(importLocalData(target.stores, file(withWeight(DEFAULT_RISK_WEIGHTS, "under-50", "rating.low", 99)))).rejects.toThrow(/risk weights/i);
    expect(loadRiskWeights(target.storage)).toEqual({ table: edited });
  });
});
