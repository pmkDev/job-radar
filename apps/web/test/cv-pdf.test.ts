import type { CvSectionKind, StructuredCv } from "@job-radar/core";
import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { renderCvPdf } from "../src/cv-pdf.js";

const HEADINGS = {
  en: { summary: "Summary", experience: "Experience", skills: "Skills", education: "Education", languages: "Languages" },
  de: { summary: "Profil", experience: "Berufserfahrung", skills: "Kenntnisse", education: "Ausbildung", languages: "Sprachen" },
} as const;

function cv(language: "de" | "en"): StructuredCv {
  const line = (text: string) => ({ text, factIds: ["fact-1"] });
  return {
    schemaVersion: 1,
    promptVersion: "cv-generation@1",
    model: "fake-model",
    language,
    headings: { ...HEADINGS[language] },
    contact: [
      { kind: "name", value: "Jordan Beispiel" },
      { kind: "email", value: "jordan.beispiel@example.com" },
      { kind: "location", value: "Münster" },
    ],
    sections: [
      { kind: "summary", lines: [line("Qualitätssicherung für größere Übergaben, Straße & Maß <ok>")] },
      { kind: "experience", lines: [line("Leitung Entwicklung bei Beispiel Software GmbH"), line("Einführung von Code-Reviews")] },
      { kind: "skills", lines: [line("TypeScript"), line("Äpfel ÖÜ ß €")] },
      { kind: "education", lines: [] },
      { kind: "languages", lines: [line("Deutsch, Englisch")] },
    ],
  };
}

/** The text of each page, as lines in reading order, read back from the file. */
async function pagesOf(bytes: Uint8Array): Promise<string[][]> {
  const { text } = await extractText(await getDocumentProxy(bytes.slice()), { mergePages: false });
  return text.map((page) => page.split("\n").map((line) => line.trim()).filter((line) => line !== ""));
}

describe("renderCvPdf", () => {
  it("is a PDF whose text, read back, has the contact first, then each non-empty section's heading and all lines in order", async () => {
    const bytes = await renderCvPdf(cv("en"));
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect((await pagesOf(bytes)).flat()).toEqual([
      "Jordan Beispiel",
      "jordan.beispiel@example.com | Münster",
      "Summary",
      "Qualitätssicherung für größere Übergaben, Straße & Maß <ok>",
      "Experience",
      "Leitung Entwicklung bei Beispiel Software GmbH",
      "Einführung von Code-Reviews",
      "Skills",
      "TypeScript",
      "Äpfel ÖÜ ß €",
      "Languages",
      "Deutsch, Englisch",
    ]);
  });

  it("uses German headings and extracts the umlauts correctly for a German CV", async () => {
    const lines = (await pagesOf(await renderCvPdf(cv("de")))).flat();
    expect(lines).toEqual(expect.arrayContaining(["Profil", "Berufserfahrung", "Kenntnisse", "Sprachen", "Qualitätssicherung für größere Übergaben, Straße & Maß <ok>", "Äpfel ÖÜ ß €"]));
    expect(lines).not.toContain("Experience");
    expect(lines).not.toContain("Ausbildung");
  });

  it("has no image-only page: every page has text and the file has no image", async () => {
    const bytes = await renderCvPdf(cv("de"));
    const pages = await pagesOf(bytes);
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) expect(page.join("").length).toBeGreaterThan(0);
    const raw = new TextDecoder("latin1").decode(bytes);
    expect(raw).not.toContain("/Subtype /Image");
    expect(raw).not.toContain("/URI");
  });

  it("keeps a long CV's text in order across pages, with text on each page", async () => {
    const long = { ...cv("en"), sections: [{ kind: "experience" as CvSectionKind, lines: Array.from({ length: 120 }, (_, index) => ({ text: `Aufgabe ${String(index + 1).padStart(3, "0")} im Team`, factIds: ["f"] })) }] };
    const pages = await pagesOf(await renderCvPdf(long));
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect(page.length).toBeGreaterThan(0);
    expect(pages.flat().filter((line) => line.startsWith("Aufgabe"))).toEqual(long.sections[0]?.lines.map((line) => line.text));
  });

  it("gives the same bytes for the same CV, twice", async () => {
    const first = await renderCvPdf(cv("de"));
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await renderCvPdf(cv("de"))).toEqual(first);
  });

  it("leaves out the contact a CV without contact does not have, and an empty section's heading", async () => {
    const structured = { ...cv("en"), contact: [], sections: [{ kind: "education" as CvSectionKind, lines: [] }, { kind: "skills" as CvSectionKind, lines: [{ text: "Rust", factIds: ["f"] }] }] };
    expect((await pagesOf(await renderCvPdf(structured))).flat()).toEqual(["Skills", "Rust"]);
  });

  it("refuses text the standard font cannot draw, naming the characters, instead of exporting garbled text", async () => {
    const structured = { ...cv("en"), contact: [{ kind: "name" as const, value: "Zofia Łukasz" }] };
    await expect(renderCvPdf(structured)).rejects.toMatchObject({ code: "UNSUPPORTED_CHARACTERS", message: expect.stringContaining("Ł") });
  });
});
