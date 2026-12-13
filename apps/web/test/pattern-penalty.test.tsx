// @vitest-environment happy-dom
import {
  defaultAiTaskSettings,
  memoryDocumentStore,
  shortlistStoreOn,
  SHORTLIST_SCHEMA_VERSION,
  type AiProviderId,
  type DemotionPattern,
  type ProfileMaster,
  type ProfileVariant,
  type Shortlist,
  type ShortlistEntry,
} from "@job-radar/core";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RiskBreakdown } from "../src/components/RiskBreakdown.js";
import { ShortlistView, type ShortlistActions } from "../src/components/ShortlistView.js";
import type { OpenPositionsState } from "../src/components/use-open-positions.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";

/** Invented data only: companies, postings and patterns are made up. */
const master: ProfileMaster = { positions: [], skills: [{ id: "skill-1", name: "Rust", years: 4 }], languages: [], education: [], certifications: [], contact: [] };
const variant: ProfileVariant = { id: "backend", label: "Backend", targetRole: "Backend Engineer", rolePresets: [], skillWeights: [{ skill: "Rust", weight: 5 }], conditions: {}, factIds: ["skill-1"] };
const pattern = (id: string, weight: number, patterns: string[], enabled = true): DemotionPattern => ({ id, label: `Label ${id}`, patterns, weight, enabled });
const people = pattern("people", 10, ["people management"]);
const founder = pattern("founder", 15, ["founder mindset"]);
const head = pattern("head", 20, ["head of"]);
const TEXT = "We expect five years of People Management and a founder mindset.";

const entry = (postingId: string, score: number): ShortlistEntry => ({
  postingId,
  company: `Company ${postingId}`,
  title: `Role ${postingId}`,
  locations: ["Berlin"],
  url: `https://fakeboard.invalid/${postingId}`,
  score,
  label: "strong",
  source: "reranker",
});
const stored = (...entries: ShortlistEntry[]): Shortlist => ({ schemaVersion: SHORTLIST_SCHEMA_VERSION, variantId: variant.id, computedAt: "2026-12-12T10:00:00.000Z", profileVersion: 1, considered: 10, passedFilters: 5, reranker: true, failedBatches: 0, entries });

const CONFIGURED: ReadonlySet<AiProviderId> = new Set(["browser"]);
let container: HTMLElement | undefined;

function mount(node: preact.VNode): HTMLElement {
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(node, container);
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

async function shortlist(entries: ShortlistEntry[], actions: Partial<ShortlistActions>, messages: Messages = en) {
  const store = shortlistStoreOn(memoryDocumentStore());
  await store.put(stored(...entries));
  const full: ShortlistActions = { jobs: [], postings: new Map(), onOpen: () => undefined, master, profileVersion: 1, settings: defaultAiTaskSettings(), configured: CONFIGURED, providerFor: () => undefined, store, ...actions };
  const root = mount(<ShortlistView variant={variant} messages={messages} actions={full} />);
  await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(entries.length));
  return root;
}

const rowsOf = (root: HTMLElement) =>
  [...root.querySelectorAll("tbody tr")].map((row) => ({
    id: row.getAttribute("data-posting"),
    total: row.querySelector('[data-part="total"] strong')?.textContent,
    pattern: row.querySelector('[data-part="pattern-penalty"]')?.textContent,
    notLoaded: row.querySelector('[data-part="pattern-text-not-loaded"]')?.textContent,
  }));

describe.each([
  ["English", en],
  ["German", de],
] as const)("the demotion pattern penalty in the shortlist in %s", (_language, messages) => {
  it("demotes a matching posting below a lower fit without a match and keeps both on the list", async () => {
    const texts: Record<string, string> = { a: TEXT, b: "Nothing special here." };
    const root = await shortlist([entry("a", 80), entry("b", 75)], { patterns: [people], loadText: async (id) => texts[id]! }, messages);
    await vi.waitFor(() => expect(rowsOf(root).map(({ id }) => id)).toEqual(["b", "a"]));
    expect(rowsOf(root)).toEqual([
      { id: "b", total: "75", pattern: undefined, notLoaded: undefined },
      { id: "a", total: "72", pattern: messages.shortlist.patternLess(10, ["Label people"]), notLoaded: undefined },
    ]);
  });

  it("never takes off more than the cap, however many patterns match", async () => {
    const root = await shortlist([entry("a", 100)], { patterns: [people, founder, pattern("head", 20, ["five years"])], loadText: async () => TEXT }, messages);
    await vi.waitFor(() => expect(rowsOf(root)[0]?.total).toBe("70"));
  });

  it("marks a posting whose text cannot be loaded and leaves its total unchanged", async () => {
    const root = await shortlist([entry("a", 80)], { patterns: [people], loadText: async () => Promise.reject(new Error("offline")) }, messages);
    await vi.waitFor(() => expect(rowsOf(root)[0]?.notLoaded).toBe(messages.shortlist.patternTextNotLoaded));
    expect(rowsOf(root)[0]).toMatchObject({ total: "80", pattern: undefined });
  });
});

describe("the shortlist without active patterns", () => {
  it("changes nothing and loads no text", async () => {
    const loadText = vi.fn(async () => TEXT);
    const root = await shortlist([entry("a", 80)], { patterns: [pattern("off", 10, ["people management"], false)], loadText });
    expect(rowsOf(root)).toEqual([{ id: "a", total: "80", pattern: undefined, notLoaded: undefined }]);
    expect(loadText).not.toHaveBeenCalled();
  });
});

const figure = (root: HTMLElement, name: string) => root.querySelector(`.risk-figure[data-figure="${name}"]`)?.textContent ?? "";
const shrinking: OpenPositionsState = { name: "ready", trend: { kind: "shrinking", open: 7, earlier: 12, daysEarlier: 28 } };

describe("the pattern penalty in the explanation", () => {
  it("lists the matched patterns with the matching text and their penalty, apart from fit and risk", () => {
    const root = mount(<RiskBreakdown fit={80} openPositions={undefined} messages={en} patterns={{ list: [people, founder, head], text: TEXT }} />);
    expect(figure(root, "fit")).toBe("Fit score80");
    expect(figure(root, "penalty")).toBe("Risk penalty0 %");
    expect(figure(root, "pattern-penalty")).toBe("Pattern penalty25 %");
    expect(figure(root, "total")).toBe("Total score60");
    const matches = [...root.querySelectorAll(".risk-pattern")].map((item) => item.textContent);
    expect(matches).toEqual(["Label people: costs 10 % People Management", "Label founder: costs 15 % founder mindset"]);
  });

  it("combines with the employer risk penalty: 80 × 0.90 × 0.75 = 54", () => {
    const root = mount(<RiskBreakdown fit={80} openPositions={shrinking} messages={en} patterns={{ list: [people, founder], text: TEXT }} />);
    expect(figure(root, "penalty")).toBe("Risk penalty10 %");
    expect(figure(root, "pattern-penalty")).toBe("Pattern penalty25 %");
    expect(figure(root, "total")).toBe("Total score54");
  });

  it("caps the pattern penalty at 30 % and says so", () => {
    const text = `${TEXT} Head of everything.`;
    const root = mount(<RiskBreakdown fit={100} openPositions={shrinking} messages={en} patterns={{ list: [people, founder, head], text }} />);
    expect(figure(root, "pattern-penalty")).toBe("Pattern penalty30 %");
    // 100 × 0.90 × 0.70 = 63
    expect(figure(root, "total")).toBe("Total score63");
    expect(root.querySelector('[data-part="patterns"]')?.textContent).toContain("capped at 30 %");
  });

  it("says that the text is not loaded and leaves the total as it was", () => {
    const root = mount(<RiskBreakdown fit={80} openPositions={shrinking} messages={en} patterns={{ list: [people], text: undefined }} />);
    expect(root.querySelector('[data-part="patterns-text-not-loaded"]')?.textContent).toBe(en.explanation.risk.patterns.notLoaded);
    expect(figure(root, "total")).toBe("Total score72");
  });

  it("shows nothing about patterns while none is active, and the same total", () => {
    const root = mount(<RiskBreakdown fit={80} openPositions={shrinking} messages={en} patterns={{ list: [pattern("off", 10, ["people management"], false)], text: TEXT }} />);
    expect(root.querySelector('[data-part="patterns"]')).toBeNull();
    expect(figure(root, "pattern-penalty")).toBe("");
    expect(figure(root, "total")).toBe("Total score72");
  });

  it("says that no active pattern matches", () => {
    const root = mount(<RiskBreakdown fit={80} openPositions={undefined} messages={en} patterns={{ list: [head], text: TEXT }} />);
    expect(root.querySelector('[data-part="patterns-none"]')?.textContent).toBe(en.explanation.risk.patterns.noMatch(1));
    expect(figure(root, "total")).toBe("Total score80");
  });
});
