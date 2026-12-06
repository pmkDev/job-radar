import { describe, expect, it } from "vitest";
import { JobRadarError } from "@job-radar/core";
import { defaultPlugins, parseCompanyList, starterCompanies } from "@job-radar/sources";

function rejection(value: unknown): string {
  try {
    parseCompanyList(value);
  } catch (error) {
    if (error instanceof JobRadarError && error.code === "INVALID_CONFIG") return error.message;
    throw error;
  }
  throw new Error("The list was accepted");
}

// Recruitee: no second neutral board of the candidate pool answers (docs/starter-companies.md).
const ONE_ENTRY_SYSTEM = "recruitee";

describe("company list schema", () => {
  it("accepts a list of known systems with valid slugs and optional names", () => {
    const list = [
      { system: "ashby", slug: "ExampleCo" },
      { system: "ashby", slug: "example-two.eu_1", name: "Example Two" },
    ];
    expect(parseCompanyList(list)).toEqual(list);
  });

  it("accepts an empty list", () => {
    expect(parseCompanyList([])).toEqual([]);
  });

  it.each([
    ["an object instead of a list", { companies: [] }, "must be a list"],
    ["an entry that is no object", ["ashby/ExampleCo"], "companies[0]: must be an object"],
    ["an unknown system", [{ system: "nosuchsystem", slug: "example" }], 'companies[0]: unknown system "nosuchsystem"'],
    ["an aggregator as system", [{ system: "arbeitnow", slug: "example" }], 'companies[0]: unknown system "arbeitnow"'],
    ["a missing slug", [{ system: "ashby" }], "companies[0]: slug must be text"],
    ["an empty slug", [{ system: "ashby", slug: "" }], 'companies[0]: invalid slug ""'],
    ["a slug with a slash", [{ system: "ashby", slug: "a/b" }], 'companies[0]: invalid slug "a/b"'],
    ["a board URL as slug", [{ system: "ashby", slug: "https://jobs.ashbyhq.com/example" }], "companies[0]: invalid slug"],
    ["a slug with a space", [{ system: "ashby", slug: "example co" }], 'companies[0]: invalid slug "example co"'],
    ["a slug that starts with a dot", [{ system: "ashby", slug: ".example" }], 'companies[0]: invalid slug ".example"'],
    ["an extra field", [{ system: "ashby", slug: "example", note: "applied" }], 'companies[0]: unexpected field "note"'],
    ["a name that is no text", [{ system: "ashby", slug: "example", name: 5 }], "companies[0]: name must be text"],
    [
      "a company listed twice",
      [
        { system: "ashby", slug: "example" },
        { system: "ashby", slug: "example" },
      ],
      'companies[1]: duplicate of companies[0] (ashby "example")',
    ],
  ])("rejects %s", (_label, value, message) => {
    expect(rejection(value)).toContain(message);
  });
});

describe("board-specific slug rules", () => {
  it.each(["example.co", "example_co", "example-"])("rejects the Recruitee slug %s and names the company and the board", (slug) => {
    const message = rejection([
      { system: "recruitee", slug: "fine-one" },
      { system: "recruitee", slug, name: "Example Co" },
    ]);
    expect(message).toContain("companies[1]");
    expect(message).toContain("Example Co");
    expect(message).toContain(slug);
    expect(message).toContain("Recruitee");
  });

  it("accepts dots and underscores on boards that allow them, and plain slugs on Recruitee", () => {
    const list = [
      { system: "ashby", slug: "example.two_1" },
      { system: "recruitee", slug: "example-two" },
    ];
    expect(parseCompanyList(list)).toEqual(list);
  });
});

describe("starter list", () => {
  it("matches the schema", () => {
    expect(parseCompanyList(starterCompanies)).toEqual(starterCompanies);
  });

  it("has two to three companies for every board system with an official plugin (one for Recruitee) and at most three for an unofficial one", () => {
    const boards = defaultPlugins.filter((plugin) => plugin.kind === "board");
    expect(boards.length).toBeGreaterThan(0);
    for (const { id, official } of boards) {
      // An unofficial plugin is off by default and the list serves the sources that run by default.
      const minimum = !official ? 0 : id === ONE_ENTRY_SYSTEM ? 1 : 2;
      const count = starterCompanies.filter(({ system }) => system === id).length;
      expect(count, `starter companies for ${id}`).toBeGreaterThanOrEqual(minimum);
      expect(count, `starter companies for ${id}`).toBeLessThanOrEqual(3);
    }
  });
});
