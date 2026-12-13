/** The part of pdfmake's browser build that the CV renderer uses (the package ships no types). */
declare module "pdfmake/build/pdfmake" {
  interface PdfOutput {
    getBuffer(): Promise<Uint8Array>;
  }
  const pdfMake: {
    addFontContainer(container: unknown): void;
    createPdf(definition: unknown): PdfOutput;
  };
  export default pdfMake;
}

declare module "pdfmake/build/standard-fonts/Helvetica" {
  const container: unknown;
  export default container;
}
