import { describe, expect, it } from "vitest";
import { emptyPatternForm, formOfPattern, patternFromForm, patternLines, type PatternForm } from "../src/demotion-pattern-form.js";

const form = (change: Partial<PatternForm> = {}): PatternForm => ({ ...emptyPatternForm(), label: "People management", patterns: "people management\ndisciplinary responsibility", weight: "12", ...change });

describe("the form of a demotion pattern", () => {
  it("builds an entry with an id from its label, one pattern per line", () => {
    expect(patternFromForm(form(), new Set())).toEqual({
      entry: { id: "people-management", label: "People management", patterns: ["people management", "disciplinary responsibility"], weight: 12, enabled: true },
    });
  });

  it("gives a new entry an id that is free, and keeps the id of an edited one", () => {
    expect(patternFromForm(form(), new Set(["people-management"]))).toMatchObject({ entry: { id: "people-management-2" } });
    expect(patternFromForm(form({ id: "kept-id" }), new Set(["kept-id"]))).toMatchObject({ entry: { id: "kept-id" } });
  });

  it("drops blank lines and trims, and reads an entry back into the same form", () => {
    expect(patternLines(" a b c \r\n\n  \n d e f")).toEqual(["a b c", "d e f"]);
    const built = patternFromForm(form({ enabled: false }), new Set());
    if (!("entry" in built)) throw new Error("expected an entry");
    expect(patternFromForm(formOfPattern(built.entry), new Set(["people-management"]))).toEqual(built);
  });

  it("refuses an empty label and an empty list of patterns", () => {
    expect(patternFromForm(form({ label: " ", patterns: " \n " }), new Set())).toEqual({
      problems: [
        { field: "label", code: "empty" },
        { field: "patterns", code: "empty" },
      ],
    });
  });

  it("names the reason for every pattern it refuses", () => {
    const result = patternFromForm(form({ patterns: "(oops\n.*\nab\n(a+)+$\nfine pattern\nfine pattern" }), new Set());
    expect("problems" in result && result.problems.map(({ code, detail }) => [code, detail?.split(":")[0]])).toEqual([
      ["invalid", "(oops"],
      ["too-broad", ".*"],
      ["too-short", "ab"],
      ["nested-quantifier", "(a+)+$"],
      ["pattern-twice", "fine pattern"],
    ]);
  });

  it.each(["", "0", "31", "2.5", "many"])("refuses the weight %j", (weight) => {
    expect(patternFromForm(form({ weight }), new Set())).toEqual({ problems: [{ field: "weight", code: "weight-range" }] });
  });
});
