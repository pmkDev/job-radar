import { JobRadarError } from "@job-radar/core";
import type { MailEvalResult } from "./mail-eval.js";

/** The limits the mail task must keep on a dataset: data kept in the repository, picked from the first measurement. */
export interface MailThresholds {
  /** The lowest share of mails whose class is the expected one. */
  classAccuracyMin: number;
  /** The lowest share of mails whose company is the expected one (or correctly left out). */
  companyAccuracyMin: number;
  /** The lowest share of mails whose role is the expected one (or correctly left out). */
  roleAccuracyMin: number;
  /** The lowest share of mails whose first proposal is the expected application (or that rightly get none). */
  matchAccuracyMin: number;
  /** The most mails that may leave an address, a number or a listed string after redaction; zero is the target. */
  leakedMailsMax: number;
}

const SHARES = ["classAccuracyMin", "companyAccuracyMin", "roleAccuracyMin", "matchAccuracyMin"] as const;

const invalid = (where: string, detail: string): JobRadarError => new JobRadarError("INVALID_CONFIG", `Invalid mail thresholds: ${where}: ${detail}`);

/** Thresholds from the text of a file. Throws `INVALID_CONFIG` naming the field at fault. */
export function parseMailThresholdsText(text: string): MailThresholds {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("thresholds", "the file is not valid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid("thresholds", "expected an object");
  const fields = value as Record<string, unknown>;
  if (fields["task"] !== "mail-classification") throw invalid("thresholds.task", 'expected "mail-classification"');
  const share = (name: (typeof SHARES)[number]): number => {
    const number = fields[name];
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > 1) throw invalid(`thresholds.${name}`, "expected a number from 0 to 1");
    return number;
  };
  const leaked = fields["leakedMailsMax"];
  if (typeof leaked !== "number" || !Number.isInteger(leaked) || leaked < 0) throw invalid("thresholds.leakedMailsMax", "expected a whole number of 0 or more");
  return { classAccuracyMin: share("classAccuracyMin"), companyAccuracyMin: share("companyAccuracyMin"), roleAccuracyMin: share("roleAccuracyMin"), matchAccuracyMin: share("matchAccuracyMin"), leakedMailsMax: leaked };
}

/** One line per limit the result misses (or cannot be measured against). Empty when every threshold holds. */
export function mailThresholdFailures(result: MailEvalResult, thresholds: MailThresholds): string[] {
  const failures: string[] = [];
  const below = (what: string, rate: number | undefined, minimum: number): void => {
    if (rate === undefined) failures.push(`${what} is undefined (no mail was classified)`);
    else if (rate < minimum) failures.push(`${what} ${rate.toFixed(4)} is below the threshold ${minimum}`);
  };
  below("class accuracy", result.classAccuracy.rate, thresholds.classAccuracyMin);
  below("company accuracy", result.company.rate, thresholds.companyAccuracyMin);
  below("role accuracy", result.role.rate, thresholds.roleAccuracyMin);
  below("match accuracy", result.match.rate, thresholds.matchAccuracyMin);
  if (result.redaction.mailsWithLeaks > thresholds.leakedMailsMax) {
    failures.push(`${result.redaction.mailsWithLeaks} mails keep an address, a number or a listed string after redaction (${result.redaction.leakedMails.join(", ")}), above the threshold ${thresholds.leakedMailsMax}`);
  }
  return failures;
}
