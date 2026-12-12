/** A UI language code such as `en`, `de` or `pt-BR`. */
export const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/** The English name of a language code, when the runtime knows it; helps the model. */
export function languageName(code: string): string | undefined {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(code);
    return name === code ? undefined : name;
  } catch {
    return undefined;
  }
}
