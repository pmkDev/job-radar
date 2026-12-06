import { describe, expect, it } from "vitest";
import { COMPANIES_STORAGE_KEY, loadCompanies, saveCompanies } from "../src/company-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const list = [{ system: "greenhouse", slug: "acme-widgets", name: "Acme Widgets" }];

describe("company store", () => {
  it("holds no list before one is saved", () => {
    expect(loadCompanies(memoryStorage())).toEqual({});
    expect(loadCompanies(undefined)).toEqual({});
  });

  it("brings a saved list back after a reload, in the schema of companies.json", () => {
    const storage = memoryStorage();
    saveCompanies(storage, list);

    expect(loadCompanies(storage)).toEqual({ list });
    expect(JSON.parse(storage.values.get(COMPANIES_STORAGE_KEY) ?? "")).toEqual(list);
  });

  it("reports a stored list it cannot read instead of throwing", () => {
    expect(loadCompanies(memoryStorage({ [COMPANIES_STORAGE_KEY]: "not json" })).problem).toBeTruthy();
    expect(loadCompanies(memoryStorage({ [COMPANIES_STORAGE_KEY]: '[{"system":"nosuchboard","slug":"x"}]' })).problem).toMatch(/unknown system/);
    expect(loadCompanies({ getItem: () => { throw new Error("blocked"); }, setItem: () => {} }).problem).toBeTruthy();
  });

  it("fails with an INVALID_CONFIG error when it cannot save", () => {
    const full = { getItem: () => null, setItem: () => { throw new Error("quota"); } };

    expect(() => saveCompanies(full, list)).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
    expect(() => saveCompanies(undefined, list)).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });
});
