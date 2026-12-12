import { describe, expect, it } from "vitest";
import { companyIdentity, jobSummary, namesCompany, type JobFields, type JobSummary } from "@job-radar/core";

function posting(fields: Partial<JobFields> = {}): JobSummary {
  return jobSummary({
    source: "acmeboard",
    nativeId: "1",
    company: "Northwind Robotics",
    title: "Backend Engineer",
    url: "https://example.test/1",
    board: "northwind",
    ...fields,
  });
}

const identityOf = (fields: Partial<JobFields> = {}) => companyIdentity(posting(fields));

describe("companyIdentity", () => {
  it("maps spellings of one company to one identity", () => {
    const spellings = [
      "Northwind Robotics",
      "NORTHWIND ROBOTICS",
      "northwind-robotics",
      "Northwind Robotics GmbH",
      "Northwind Robotics, Inc.",
      "Northwind  Robotics Ltd.",
      "Northwind Robotics GmbH & Co. KG",
      "  Northwind Robotics  ",
    ];
    const identities = new Set(spellings.map((company) => identityOf({ company })));
    expect(identities.size).toBe(1);
  });

  it("ignores diacritics", () => {
    expect(identityOf({ company: "Café Müller AG" })).toBe(identityOf({ company: "Cafe Muller" }));
    expect(identityOf({ company: "Łódź Systems" })).toBe(identityOf({ company: "Lodz Systems" }));
  });

  it("gives the same identity whichever source or board lists the company", () => {
    const fromBoard = identityOf({ source: "acmeboard", board: "northwind" });
    const fromFeed = identityOf({ source: "feedone", nativeId: "77", board: undefined });
    expect(fromFeed).toBe(fromBoard);
  });

  it("keeps different companies apart", () => {
    const names = ["Northwind Robotics", "Northwind Labs", "Southwind Robotics", "Contoso", "Contoso Foods", "Fabrikam"];
    const identities = new Set(names.map((company) => identityOf({ company })));
    expect(identities.size).toBe(names.length);
  });

  it("does not let a company name that only differs by a legal form from another word collide", () => {
    expect(identityOf({ company: "Acme AG" })).not.toBe(identityOf({ company: "Acme Foods AG" }));
  });

  it("falls back to board system and slug when the name is empty", () => {
    const one = identityOf({ company: "", board: "northwind" });
    expect(one).toBe(identityOf({ company: "   ", board: "Northwind", nativeId: "2" }));
    expect(one).not.toBe(identityOf({ company: "", board: "contoso" }));
    expect(one).not.toBe(identityOf({ company: "", source: "otherboard", board: "northwind" }));
    expect(one).not.toBe(identityOf({ company: "Northwind Robotics" }));
  });

  it("falls back to board system and slug when the name is only a legal form or a placeholder", () => {
    const names = ["GmbH", "Inc.", "Confidential", "company confidential", "Anonymous", "Unknown", "n/a", "-", "Undisclosed Company"];
    const bySlug = (board: string) => new Set(names.map((company) => identityOf({ company, board })));
    expect(bySlug("northwind").size).toBe(1);
    expect(bySlug("contoso").size).toBe(1);
    expect([...bySlug("northwind")][0]).not.toBe([...bySlug("contoso")][0]);
  });

  it("keeps a real company whose name contains a placeholder word", () => {
    expect(identityOf({ company: "Confidential Shredding Ltd" })).not.toBe(identityOf({ company: "", board: "northwind" }));
  });

  it("gives a posting with neither usable name nor board an identity of its own, stable across calls", () => {
    const first = posting({ company: "", board: undefined, nativeId: "5" });
    const second = posting({ company: "", board: undefined, nativeId: "6" });
    expect(companyIdentity(first)).toBe(companyIdentity(first));
    expect(companyIdentity(first)).not.toBe(companyIdentity(second));
  });

  it("never lets a named company collide with a fallback identity", () => {
    expect(identityOf({ company: "board:acmeboard:northwind" })).not.toBe(identityOf({ company: "", board: "northwind" }));
  });

  it("is usable as a plain string key", () => {
    expect(typeof identityOf()).toBe("string");
    expect(identityOf()).not.toBe("");
  });
});

describe("namesCompany", () => {
  it("is true for a name and false for an empty one, a legal form only, or a placeholder", () => {
    expect(namesCompany("Northwind Robotics GmbH")).toBe(true);
    expect(namesCompany("")).toBe(false);
    expect(namesCompany("  GmbH ")).toBe(false);
    expect(namesCompany("Confidential")).toBe(false);
    expect(namesCompany("Unknown Company")).toBe(false);
  });
});
