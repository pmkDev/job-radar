import { describe, expect, it } from "vitest";
import { JobRadarError, parseSkillSynonyms, quoteSupportsClaim, SKILL_SYNONYMS, type SkillSynonymGroup } from "@job-radar/core";

describe("the shipped skill and synonym list", () => {
  it("passes its own validation and has every id once", () => {
    expect(parseSkillSynonyms(SKILL_SYNONYMS)).toEqual(SKILL_SYNONYMS);
    expect(new Set(SKILL_SYNONYMS.map(({ id }) => id)).size).toBe(SKILL_SYNONYMS.length);
  });

  it("covers the examples of the ticket in English and German", () => {
    expect(quoteSupportsClaim("Kubernetes", "K8s")).toBe(true);
    expect(quoteSupportsClaim("people management", "team lead")).toBe(true);
    expect(quoteSupportsClaim("Personalführung", "Teamleitung")).toBe(true);
    expect(quoteSupportsClaim("Maschinelles Lernen", "machine learning")).toBe(true);
  });

  it("holds no contact detail, key or address", () => {
    const text = JSON.stringify(SKILL_SYNONYMS);
    expect(text).not.toMatch(/@|https?:|\/\/\w/);
  });
});

describe("parseSkillSynonyms", () => {
  const group = (changes: object = {}) => ({ id: "kubernetes", terms: ["Kubernetes", "K8s"], ...changes });

  it("parses a list and trims the terms", () => {
    expect(parseSkillSynonyms([group({ terms: [" Kubernetes ", "K8s"] })])).toEqual([{ id: "kubernetes", terms: ["Kubernetes", "K8s"] }]);
  });

  it.each([
    ["no list", { id: "x" }],
    ["an entry that is no object", ["kubernetes"]],
    ["an unknown field", [group({ label: "K8s" })]],
    ["an id with capitals", [group({ id: "Kubernetes" })]],
    ["a missing id", [{ terms: ["a", "b"] }]],
    ["a duplicate id", [group(), group({ terms: ["Container orchestration", "Orchestrierung"] })]],
    ["no terms", [group({ terms: [] })]],
    ["terms that are no list", [group({ terms: "K8s" })]],
    ["a single term", [group({ terms: ["Kubernetes"] })]],
    ["an empty term", [group({ terms: ["Kubernetes", ""] })]],
    ["a term of blanks", [group({ terms: ["Kubernetes", "   "] })]],
    ["a term that is no text", [group({ terms: ["Kubernetes", 8] })]],
    ["a duplicate term in one entry", [group({ terms: ["Kubernetes", "kubernetes"] })]],
    ["a duplicate term that differs in accents and spacing", [group({ terms: ["Führung  Team", "Fuhrung Team"] })]],
    ["a term that two entries hold", [group(), group({ id: "k8s-ops", terms: ["K8S", "Cluster operations"] })]],
  ])("rejects %s with INVALID_CONFIG", (_name, input) => {
    expect(() => parseSkillSynonyms(input)).toThrow(JobRadarError);
    expect(() => parseSkillSynonyms(input)).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });

  it("names the entry at fault", () => {
    expect(() => parseSkillSynonyms([group(), group({ id: "docker", terms: ["Docker", ""] })])).toThrow(/entry 2 \("docker"\)/);
  });
});

describe("quoteSupportsClaim", () => {
  it("accepts the claim's own wording in the quote, ignoring case, accents and spacing", () => {
    expect(quoteSupportsClaim("Rust", "We write RUST every day")).toBe(true);
    expect(quoteSupportsClaim("Führungserfahrung", "FUHRUNGSERFAHRUNG von Vorteil")).toBe(true);
    expect(quoteSupportsClaim("code reviews", "we value  code\nreviews")).toBe(true);
  });

  it("accepts a listed synonym in either direction", () => {
    expect(quoteSupportsClaim("K8s", "Kubernetes cluster")).toBe(true);
    expect(quoteSupportsClaim("Kubernetes", "K8s-Cluster betreiben")).toBe(true);
  });

  it("decides nothing for an empty claim or quote, or unrelated wording", () => {
    expect(quoteSupportsClaim("", "K8s")).toBe(false);
    expect(quoteSupportsClaim("Kubernetes", "  ")).toBe(false);
    expect(quoteSupportsClaim("Kubernetes", "Docker")).toBe(false);
  });

  it("uses the list given instead of the shipped one", () => {
    const own: SkillSynonymGroup[] = [{ id: "welding", terms: ["Welding", "Schweißen"] }];
    expect(quoteSupportsClaim("Welding", "Schweißen von Stahl", own)).toBe(true);
    expect(quoteSupportsClaim("Kubernetes", "K8s", own)).toBe(false);
  });
});
