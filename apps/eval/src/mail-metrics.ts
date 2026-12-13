import { companyIdentity, MAIL_CLASSES, type MailClass } from "@job-radar/core";

/** A class the model answered, or `failed` for a mail whose answers never followed the schema. */
export type PredictedClass = MailClass | "failed";

export const PREDICTED_CLASSES: readonly PredictedClass[] = [...MAIL_CLASSES, "failed"];

/** Rows are the expected classes, columns what the classifier answered. */
export type ConfusionTable = Record<MailClass, Record<PredictedClass, number>>;

export function confusionTable(pairs: readonly { expected: MailClass; predicted: PredictedClass }[]): ConfusionTable {
  const table = Object.fromEntries(MAIL_CLASSES.map((expected) => [expected, Object.fromEntries(PREDICTED_CLASSES.map((predicted) => [predicted, 0]))])) as ConfusionTable;
  for (const { expected, predicted } of pairs) table[expected][predicted] += 1;
  return table;
}

/** `correct / total`, or undefined without any mail. */
export function share(correct: number, total: number): number | undefined {
  return total === 0 ? undefined : correct / total;
}

/** Words of a title, case and accents ignored, so that "Backend-Entwickler (m/w/d)" and "backend entwickler (m/w/d)" are one. */
function titleKey(title: string): string {
  return title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter((word) => word !== "").join(" ");
}

/** Whether the company the model named is the expected one: legal forms, case and accents do not matter. Both absent is correct. */
export function companyMatches(expected: string | null, actual: string | undefined): boolean {
  if (expected === null || actual === undefined) return expected === null && actual === undefined;
  const identity = companyKey(expected);
  return identity.startsWith("name:") && identity === companyKey(actual);
}

/** Whether the role the model named is the expected one: case, accents and punctuation do not matter. Both absent is correct. */
export function roleMatches(expected: string | null, actual: string | undefined): boolean {
  if (expected === null || actual === undefined) return expected === null && actual === undefined;
  return titleKey(expected) === titleKey(actual);
}

/** The core's company identity of a bare name: `name:<normalised name>` when the name names a company. */
function companyKey(company: string): string {
  return companyIdentity({ id: "", source: "", company, board: "" });
}
