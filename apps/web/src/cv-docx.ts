import type { StructuredCv } from "@job-radar/core";

/** The MIME type of a DOCX file, for the download. */
export const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The language tag of the document's text, so that a word processor spells and hyphenates in the CV's language. */
const LANGUAGE_TAG = { de: "de-DE", en: "en-GB" } as const;

/**
 * Renders a structured CV with the fixed ATS-friendly template: one column; the name as the title and the other contact
 * entries in the next line; each non-empty section as a standard heading (German or English by the CV's language, taken
 * from the CV) followed by its lines, in order. The summary is plain paragraphs and the other sections are bulleted lists.
 * No table, column, text box or image. The same CV always gives the same document content: every part of the package is
 * identical except the library's own time stamps (the creation and modification time in `docProps/core.xml` and the zip's file
 * times), which it takes from the clock and gives no option to set. The library loads on the first call, as its own chunk, so the app's start
 * does not grow. Fails with the library's error only if it cannot load.
 */
export async function renderCvDocx(cv: StructuredCv): Promise<Uint8Array> {
  const { Document, HeadingLevel, Packer, Paragraph, TextRun } = await import("docx");
  const name = cv.contact.filter(({ kind }) => kind === "name").map(({ value }) => value);
  const others = cv.contact.filter(({ kind }) => kind !== "name").map(({ value }) => value);
  const children: InstanceType<typeof Paragraph>[] = [];
  if (name.length > 0) children.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(name.join(" "))] }));
  if (others.length > 0) children.push(new Paragraph({ children: [new TextRun(others.join(" | "))] }));
  for (const section of cv.sections) {
    if (section.lines.length === 0) continue;
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(cv.headings[section.kind])] }));
    for (const line of section.lines) {
      children.push(new Paragraph(section.kind === "summary" ? { children: [new TextRun(line.text)] } : { bullet: { level: 0 }, children: [new TextRun(line.text)] }));
    }
  }
  const document = new Document({
    ...(name.length > 0 ? { title: name.join(" ") } : {}),
    styles: { default: { document: { run: { font: "Arial", size: 22, language: { value: LANGUAGE_TAG[cv.language] } } } } },
    sections: [{ children }],
  });
  return new Uint8Array(await Packer.toArrayBuffer(document));
}
