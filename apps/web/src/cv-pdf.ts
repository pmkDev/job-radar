import { JobRadarError, type StructuredCv } from "@job-radar/core";

/** The MIME type of a PDF file, for the download. */
export const PDF_MIME_TYPE = "application/pdf";

/** A4 in points; the margins leave a plain page without header or footer. */
const PAGE_MARGINS: [number, number, number, number] = [56, 56, 56, 56];

/** Windows-1252 (what the PDF standard font Helvetica draws) minus ASCII: the characters of its upper half that have a glyph. */
const WINDOWS_1252_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ" + " -ÿ";
const OUTSIDE_WINDOWS_1252 = new RegExp(`[^\\n\\t\\x20-\\x7e${WINDOWS_1252_EXTRA}]`, "gu");

/**
 * Renders a structured CV as a PDF with the same fixed ATS-friendly template as the DOCX (`renderCvDocx`): one column; the name
 * as the title and the other contact entries in the next line; each non-empty section as a standard heading (German or English
 * by the CV's language) followed by its lines, in order. The summary is plain paragraphs and the other sections are bulleted
 * lists. The text is real, extractable text in reading order, in the PDF standard font Helvetica (nothing is embedded, so no
 * font is fetched); it covers German and the rest of Windows-1252. There is no table, column, image or link. The same CV gives
 * the same bytes: the creation date is fixed. The library loads on the first call, as its own chunk, so the app's start does not
 * grow.
 *
 * Fails with a `JobRadarError` coded `UNSUPPORTED_CHARACTERS` that names the characters when the CV contains any outside Windows-1252 (for example Polish ł), because
 * Helvetica would draw them as the wrong letters and an ATS would read the garbled text; nothing is exported then. Fails with
 * the library's error if it cannot load.
 */
export async function renderCvPdf(cv: StructuredCv): Promise<Uint8Array> {
  const name = cv.contact.filter(({ kind }) => kind === "name").map(({ value }) => value);
  const others = cv.contact.filter(({ kind }) => kind !== "name").map(({ value }) => value);
  const content: object[] = [];
  if (name.length > 0) content.push({ text: name.join(" "), style: "title" });
  if (others.length > 0) content.push({ text: others.join(" | "), style: "contact" });
  for (const section of cv.sections) {
    if (section.lines.length === 0) continue;
    content.push({ text: cv.headings[section.kind], style: "heading" });
    if (section.kind === "summary") for (const line of section.lines) content.push({ text: line.text, style: "line" });
    else content.push({ ul: section.lines.map((line) => ({ text: line.text, style: "line" })), style: "list" });
  }

  const text = [...name, ...others, ...cv.sections.flatMap((section) => (section.lines.length > 0 ? [cv.headings[section.kind], ...section.lines.map((line) => line.text)] : []))].join("\n");
  const outside = [...new Set(text.match(OUTSIDE_WINDOWS_1252) ?? [])];
  if (outside.length > 0) throw new JobRadarError("UNSUPPORTED_CHARACTERS", `The PDF font cannot draw these characters: ${outside.join(" ")}`);

  const [{ default: pdfMake }, { default: helvetica }] = await Promise.all([import("pdfmake/build/pdfmake"), import("pdfmake/build/standard-fonts/Helvetica")]);
  pdfMake.addFontContainer(helvetica);
  const definition = {
    pageSize: "A4",
    pageMargins: PAGE_MARGINS,
    info: { ...(name.length > 0 ? { title: name.join(" ") } : {}), creationDate: new Date(0) },
    language: cv.language === "de" ? "de-DE" : "en-GB",
    defaultStyle: { font: "Helvetica", fontSize: 10.5, lineHeight: 1.2 },
    styles: {
      title: { fontSize: 20, bold: true, margin: [0, 0, 0, 4] },
      contact: { margin: [0, 0, 0, 8] },
      heading: { fontSize: 13, bold: true, margin: [0, 10, 0, 4] },
      line: { margin: [0, 0, 0, 2] },
      list: { margin: [0, 0, 0, 2] },
    },
    content,
  };
  return new Uint8Array(await pdfMake.createPdf(definition).getBuffer());
}
