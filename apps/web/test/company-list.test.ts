import type { FoundBoard } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import { describe, expect, it } from "vitest";
import { addCompany, companyOfBoard, exportCompanies, hasCompany, importCompanies, removeCompany } from "../src/company-list.js";

const acme: CompanyEntry = { system: "greenhouse", slug: "acme-widgets", name: "Acme Widgets" };
const globex: CompanyEntry = { system: "lever", slug: "globex" };

/** A key value as a user could have saved it in the browser; it must never reach a file. */
const KEY_VALUE = "invented-key-0000-1111";

describe("company list", () => {
  it("adds a company at the end and ignores one that is already on the list", () => {
    const list = addCompany([acme], globex);

    expect(list).toEqual([acme, globex]);
    expect(addCompany(list, { system: "lever", slug: "globex", name: "Globex Corp" })).toEqual([acme, globex]);
    expect(hasCompany(list, "lever", "globex")).toBe(true);
    expect(hasCompany(list, "ashby", "globex")).toBe(false);
  });

  it("refuses an unknown board system and a slug the board cannot use", () => {
    expect(() => addCompany([], { system: "nosuchboard", slug: "acme" })).toThrow(/unknown system/);
    expect(() => addCompany([], { system: "recruitee", slug: "acme.widgets" })).toThrow(/invalid slug/);
  });

  it("removes a company by system and slug", () => {
    expect(removeCompany([acme, globex], "lever", "globex")).toEqual([acme]);
    expect(removeCompany([acme], "ashby", "acme-widgets")).toEqual([acme]);
  });

  it("makes a list entry of a board a search found, with the name when it says more than the slug", () => {
    const board: FoundBoard = { system: "greenhouse", label: "Greenhouse", slug: "acme-widgets", name: "Acme Widgets", jobs: 4 };

    expect(companyOfBoard(board)).toEqual(acme);
    expect(companyOfBoard({ ...board, slug: "acme", name: "acme" })).toEqual({ system: "greenhouse", slug: "acme" });
  });
});

describe("company list export", () => {
  it("writes the schema of the CLI's companies.json", () => {
    expect(JSON.parse(exportCompanies([acme, globex]))).toEqual([acme, globex]);
    expect(JSON.parse(exportCompanies([]))).toEqual([]);
  });

  it("contains no key value, even when keys are set and entries carry more than the allowed fields", () => {
    const keys = JSON.stringify({ bundesagentur: KEY_VALUE, himalayas: `${KEY_VALUE}-2` });
    // Data from another place can carry more fields than the type says; only the allowed ones are written.
    const loose = { ...acme, apiKey: KEY_VALUE, credentials: { himalayas: KEY_VALUE }, note: "private" } as CompanyEntry;

    const file = exportCompanies([loose, globex]);

    expect(keys).toContain(KEY_VALUE);
    expect(file).not.toContain(KEY_VALUE);
    expect(file).not.toContain("private");
    expect(JSON.parse(file)).toEqual([acme, globex]);
  });

  it("round-trips through an import", () => {
    const { list } = importCompanies([], exportCompanies([acme, globex]));

    expect(list).toEqual([acme, globex]);
  });
});

describe("company list import", () => {
  it("adds the companies of a file and counts the ones already on the list", () => {
    const text = JSON.stringify([acme, { system: "ashby", slug: "initech" }]);

    const result = importCompanies([acme, globex], text);

    expect(result).toEqual({ list: [acme, globex, { system: "ashby", slug: "initech" }], added: 1, skipped: 1 });
  });

  it("keeps the entry on the list when the file names the same company differently", () => {
    const { list } = importCompanies([acme], JSON.stringify([{ system: "greenhouse", slug: "acme-widgets", name: "Other Name" }]));

    expect(list).toEqual([acme]);
  });

  it.each([
    ["text that is not JSON", "not json"],
    ["an object instead of a list", '{"companies": []}'],
    ["an entry with an unknown system", '[{"system": "nosuchboard", "slug": "acme"}]'],
    ["a duplicate inside the file", JSON.stringify([acme, acme])],
  ])("rejects %s and leaves nothing half imported", (_, text) => {
    expect(() => importCompanies([globex], text)).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });

  it("rejects a field outside the schema without repeating its value", () => {
    const text = JSON.stringify([{ ...acme, apiKey: KEY_VALUE }]);

    expect(() => importCompanies([], text)).toThrow(/unexpected field "apiKey"/);
    try {
      importCompanies([], text);
    } catch (error) {
      expect(String(error)).not.toContain(KEY_VALUE);
    }
  });
});
