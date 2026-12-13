import { describe, expect, it } from "vitest";
import {
  acceptSuggestion,
  applicationFor,
  assessPatterns,
  defaultAiTaskSettings,
  fakeAiProvider,
  patternSetKey,
  patternSuggestionFrom,
  pendingSuggestions,
  summarizeRejections,
  withEventAdded,
  type Application,
  type DemotionPattern,
} from "@job-radar/core";

function rejected(id: string, title: string, text: string, appliedOn: string): Application {
  const base = applicationFor({ snapshot: { id, sourceId: "fakeboard", source: "Fake Board", company: `Company ${id}`, title, locations: [], workModel: "unknown", remote: false }, text, appliedOn });
  return withEventAdded(base, { kind: "rejection", on: "2026-11-01" });
}

const HISTORY = [
  rejected("r1", "Head of Platform", "Proven people management of large teams.", "2026-10-01"),
  rejected("r2", "Director of Engineering", "People management for several teams.", "2026-10-02"),
  rejected("r3", "Backend Engineer", "Kotlin and Spring.", "2026-10-03"),
];
const MODEL = defaultAiTaskSettings()["rejection-summary"].model;
const LIST: DemotionPattern[] = [{ id: "founder", label: "Founder", patterns: ["founder mindset"], weight: 5, enabled: true }];

describe("pattern suggestions from the rejection summary", () => {
  it("come with the theme as evidence and are inactive: the list and the penalty stay as they were", async () => {
    const fake = fakeAiProvider({
      structured: [JSON.stringify({ themes: [{ title: "People management", summary: "The postings ask for leading teams.", applications: ["A2", "A3"], suggestedLabel: "People management", suggestedPatterns: ["people management"] }] })],
    });
    const summary = await summarizeRejections(fake.provider, { model: MODEL, applications: HISTORY, uiLanguage: "en" });
    const [theme] = summary.themes;
    expect(theme?.applicationIds).toEqual(["r2", "r1"]);
    expect(theme?.suggestion).toMatchObject({ label: "People management", patterns: ["people management"], usable: true, problems: [] });
    // Not in the list, so no posting is demoted by it.
    expect(assessPatterns("Proven people management of large teams.", LIST).penalty).toBe(0);
  });

  it("leave a theme without a suggestion when the model proposes no pattern", async () => {
    const fake = fakeAiProvider({ structured: [JSON.stringify({ themes: [{ title: "Seniority", summary: "Head-level roles.", applications: ["A1", "A3"] }] })] });
    const summary = await summarizeRejections(fake.provider, { model: MODEL, applications: HISTORY, uiLanguage: "en" });
    expect(summary.themes[0]?.suggestion).toBeUndefined();
  });

  it("mark an unusable pattern and refuse to accept it", () => {
    const suggestion = patternSuggestionFrom("Broken", ["(oops", ".*", "team lead"]);
    expect(suggestion?.usable).toBe(false);
    expect(suggestion?.problems.map(({ pattern, code }) => [pattern, code])).toEqual([
      ["(oops", "invalid"],
      [".*", "too-broad"],
    ]);
    expect(() => acceptSuggestion(LIST, suggestion!, "Broken")).toThrow(/cannot be accepted/);
  });

  it("are accepted into the list as a switched-on entry that then demotes", () => {
    const suggestion = patternSuggestionFrom("People management", ["people management"])!;
    const next = acceptSuggestion(LIST, suggestion, "ignored fallback");
    expect(next).toHaveLength(2);
    expect(next[1]).toEqual({ id: "people-management", label: "People management", patterns: ["people management"], weight: 10, enabled: true });
    expect(LIST).toHaveLength(1);
    expect(assessPatterns("Proven people management of large teams.", next).penalty).toBeGreaterThan(0);
  });

  it("use the theme title when the model gave no label, and refuse the same patterns twice", () => {
    const suggestion = patternSuggestionFrom("", ["Founder Mindset"])!;
    expect(suggestion.key).toBe(patternSetKey(["founder mindset"]));
    expect(() => acceptSuggestion(LIST, suggestion, "Founder expectation")).toThrow(/already holds/);
    const other = patternSuggestionFrom("", ["on call"])!;
    expect(acceptSuggestion(LIST, other, "On call duty")[1]?.label).toBe("On call duty");
  });

  it("stay ignored: an ignored key or one already in the list is not offered again, whatever the order and case", () => {
    const themes = [
      { suggestion: patternSuggestionFrom("a", ["people management", "line management"]) },
      { suggestion: patternSuggestionFrom("b", ["founder mindset"]) },
      { suggestion: patternSuggestionFrom("c", ["on call"]) },
      {},
    ];
    const ignored = new Set([patternSetKey(["Line management", "People management"])]);
    const pending = pendingSuggestions(themes, ignored, LIST);
    expect(pending.map(({ suggestion }) => suggestion?.label)).toEqual(["c"]);
  });
});
