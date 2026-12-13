import type { CvSectionKind, StructuredCv } from "@job-radar/core";
import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { renderCvDocx } from "../src/cv-docx.js";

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

async function documentXml(structured: StructuredCv): Promise<{ xml: string; files: string[] }> {
  const files = unzipSync(await renderCvDocx(structured));
  return { xml: strFromU8(files["word/document.xml"] ?? new Uint8Array()), files: Object.keys(files) };
}

/** The text of the document's paragraphs, in order. */
function paragraphs(xml: string): string[] {
  return [...xml.matchAll(/<w:p[ >].*?<\/w:p>/gs)].map(([paragraph]) =>
    [...paragraph.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(([, text]) => text ?? "").join("").replaceAll("&amp;", "&").replaceAll("&lt;", "<").replaceAll("&gt;", ">"),
  );
}

describe("renderCvDocx", () => {
  it("writes the contact first, then each non-empty section's standard heading and all lines in order", async () => {
    const { xml } = await documentXml(cv("en"));
    expect(paragraphs(xml)).toEqual([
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

  it("uses German headings for a German CV and English ones for an English CV", async () => {
    const german = paragraphs((await documentXml(cv("de"))).xml);
    const english = paragraphs((await documentXml(cv("en"))).xml);
    expect(german).toEqual(expect.arrayContaining(["Profil", "Berufserfahrung", "Kenntnisse", "Sprachen"]));
    expect(english).toEqual(expect.arrayContaining(["Summary", "Experience", "Skills", "Languages"]));
    expect(german).not.toContain("Experience");
    expect(english).not.toContain("Berufserfahrung");
    expect(german).not.toContain("Ausbildung");
  });

  it("contains no table, column, text box or image", async () => {
    const { xml, files } = await documentXml(cv("de"));
    for (const element of ["<w:tbl", "<w:cols", "<w:txbxContent", "<w:drawing", "<w:pict", "<w:object", "<mc:AlternateContent", "<w:sdt"]) expect(xml).not.toContain(element);
    expect(files.filter((file) => file.startsWith("word/media/") || file.startsWith("word/embeddings/"))).toEqual([]);
  });

  it("keeps the umlauts and sets the document language by the CV's", async () => {
    const { xml, files } = await documentXml(cv("de"));
    expect(xml).toContain("Qualitätssicherung für größere Übergaben");
    expect(strFromU8(unzipSync(await renderCvDocx(cv("de")))["word/styles.xml"] ?? new Uint8Array())).toContain('w:val="de-DE"');
    expect(files).toContain("word/document.xml");
  });

  it("gives the same document content for the same CV, twice", async () => {
    // The library stamps docProps/core.xml with the clock; everything else is content.
    const parts = async () =>
      Object.entries(unzipSync(await renderCvDocx(cv("de"))))
        .filter(([name]) => name !== "docProps/core.xml")
        .map(([name, bytes]) => [name, strFromU8(bytes)]);
    const first = await parts();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await parts()).toEqual(first);
  });

  it("leaves out the contact lines a CV without contact does not have, and an empty section's heading", async () => {
    const structured = { ...cv("en"), contact: [], sections: [{ kind: "education" as CvSectionKind, lines: [] }, { kind: "skills" as CvSectionKind, lines: [{ text: "Rust", factIds: ["f"] }] }] };
    expect(paragraphs((await documentXml(structured)).xml)).toEqual(["Skills", "Rust"]);
  });
});
