import { describe, expect, it } from "vitest";
import { isChoiceOnlySource, searchTermsFor, sourceSettingsProblem, type SourcePlugin } from "@job-radar/core";

function plugin(id: string, kind: SourcePlugin["kind"], settings: SourcePlugin["settings"] = {}): SourcePlugin {
  return {
    id,
    label: id,
    kind,
    site: `https://${id}.example`,
    format: "json",
    official: true,
    terms: { url: `https://${id}.example/terms` },
    credentials: [],
    settings,
    requests: () => [],
    parse: () => ({ jobs: [] }),
  };
}

const selection = { searchTerms: ["Backend Engineer", "Data Engineer"] };

describe("searchTermsFor", () => {
  it("gives a choice-only source the terms of the chosen roles", () => {
    expect(searchTermsFor(plugin("ba", "aggregator"), [], { ...selection, chosenSearchTerms: ["Product Manager"] })).toEqual(["Product Manager"]);
  });

  it("gives a choice-only source one broad term when nothing was chosen", () => {
    expect(searchTermsFor(plugin("ba", "aggregator"), [], selection)).toEqual(["Software"]);
  });

  it("gives other aggregators the selection's terms and boards none", () => {
    expect(searchTermsFor(plugin("feed", "aggregator"), [], selection)).toEqual(selection.searchTerms);
    expect(searchTermsFor(plugin("ba", "board"), [], selection)).toEqual([]);
  });

  it("lets an override replace everything", () => {
    expect(searchTermsFor(plugin("ba", "aggregator"), ["Designer"], { ...selection, chosenSearchTerms: ["Product Manager"] })).toEqual(["Designer"]);
  });

  it("names the choice-only sources", () => {
    expect([isChoiceOnlySource("ba"), isChoiceOnlySource("feed")]).toEqual([true, false]);
  });
});

describe("sourceSettingsProblem", () => {
  const plugins = [plugin("feed", "aggregator", { maxAgeDays: { max: 60 } })];

  it("accepts settings within the bounds", () => {
    expect(sourceSettingsProblem(plugins, { feed: { maxAgeDays: 60, maxPages: 500 } })).toBeUndefined();
  });

  it("names a source no plugin has", () => {
    expect(sourceSettingsProblem(plugins, { nosuchsource: {} })).toBe('unknown source "nosuchsource" in sources; known sources: feed');
  });

  it("names a value above the source's bound", () => {
    expect(sourceSettingsProblem(plugins, { feed: { maxAgeDays: 61 } })).toBe("sources.feed: maxAgeDays must be at most 60, got 61");
  });
});
