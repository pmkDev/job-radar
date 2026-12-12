import { describe, expect, it } from "vitest";
import { findQuote } from "../src/index.js";

const GERMAN = "Wir suchen eine Entwicklerin für unser Team in Zürich.\nDu bringst Erfahrung mit TypeScript mit.";
const ENGLISH = "We are hiring a backend engineer.\nYou will design reliable services and mentor juniors.";

function foundText(text: string, quote: string): string | null {
  const range = findQuote(text, quote);
  return range === null ? null : text.slice(range.start, range.end);
}

describe("findQuote", () => {
  it("returns the range of a literal quote", () => {
    expect(findQuote(ENGLISH, "reliable services")).toEqual({ start: 50, end: 67 });
    expect(foundText(ENGLISH, "backend engineer")).toBe("backend engineer");
  });

  it("finds a quote that differs only in case or accents", () => {
    expect(foundText(GERMAN, "ENTWICKLERIN FUR UNSER TEAM")).toBe("Entwicklerin für unser Team");
    expect(foundText(GERMAN, "team in zurich")).toBe("Team in Zürich");
  });

  it("finds a quote across line breaks and uneven whitespace", () => {
    expect(foundText(GERMAN, "in Zürich. Du bringst")).toBe("in Zürich.\nDu bringst");
    expect(foundText("Build   tools\t and pipelines", "tools and pipelines")).toBe("tools\t and pipelines");
    expect(foundText(ENGLISH, "  engineer. You will  ")).toBe("engineer.\nYou will");
  });

  it("finds a word that the posting hyphenates at a line break", () => {
    const hyphenated = "Du entwickelst Ent-\nwicklungswerkzeuge für unser Team.";
    expect(foundText(hyphenated, "Entwicklungswerkzeuge für unser Team")).toBe("Ent-\nwicklungswerkzeuge für unser Team");
    expect(foundText(hyphenated, "Ent-wicklungswerkzeuge")).toBe("Ent-\nwicklungswerkzeuge");
    expect(foundText(hyphenated, "Entwicklungswerkzeuge")).toBe("Ent-\nwicklungswerkzeuge");
  });

  it("keeps a real hyphen when a compound word breaks after it", () => {
    const compound = "We value Open-\nSource experience and front-end skills.";
    expect(foundText(compound, "Open-Source experience")).toBe("Open-\nSource experience");
    expect(foundText(compound, "OpenSource experience")).toBe("Open-\nSource experience");
  });

  it("ignores curly versus straight quotes", () => {
    const curly = "You “own” the pipeline and don’t wait for „approval“.";
    expect(foundText(curly, 'You "own" the pipeline')).toBe("You “own” the pipeline");
    expect(foundText(curly, "don't wait for \"approval\"")).toBe("don’t wait for „approval“");
    expect(foundText('She said "ship it" today', "“ship it”")).toBe('"ship it"');
  });

  it("ignores the type of dash", () => {
    const dashes = "Hybrid – two days on site, full‑time role, 2020—2024 roadmap";
    expect(foundText(dashes, "Hybrid - two days")).toBe("Hybrid – two days");
    expect(foundText(dashes, "full-time role")).toBe("full‑time role");
    expect(foundText(dashes, "2020-2024")).toBe("2020—2024");
  });

  it("does not find a quote with a changed, added or missing word", () => {
    expect(findQuote(ENGLISH, "design stable services")).toBeNull();
    expect(findQuote(ENGLISH, "design reliable cloud services")).toBeNull();
    expect(findQuote(ENGLISH, "design services")).toBeNull();
    expect(findQuote(GERMAN, "Du bringst Erfahrung mit Python mit")).toBeNull();
  });

  it("does not find a quote that is absent or longer than the text", () => {
    expect(findQuote(ENGLISH, "data scientist")).toBeNull();
    expect(findQuote("short", "short and then some")).toBeNull();
    expect(findQuote("", "anything")).toBeNull();
  });

  it("never finds an empty or whitespace-only quote", () => {
    expect(findQuote(ENGLISH, "")).toBeNull();
    expect(findQuote(ENGLISH, "   \n\t ")).toBeNull();
    expect(findQuote(ENGLISH, " ")).toBeNull();
    expect(findQuote("", "")).toBeNull();
  });

  it("reports the first occurrence", () => {
    const repeated = "Remote first. Remote friendly.";
    expect(findQuote(repeated, "remote")).toEqual({ start: 0, end: 6 });
  });
});
