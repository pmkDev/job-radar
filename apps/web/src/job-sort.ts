import type { WorkModel } from "@job-radar/core";
import type { JobRow } from "./radar.js";

/** The columns the table sorts by. */
export type SortKey = "company" | "title" | "locations" | "workModel" | "posted" | "compensation" | "source";

export interface SortState {
  key: SortKey;
  direction: "asc" | "desc";
}

/** The newest jobs first. */
export const DEFAULT_SORT: SortState = { key: "posted", direction: "desc" };

/** The columns whose first click shows the largest value first: the newest and the best paid job. */
const LARGEST_FIRST: readonly SortKey[] = ["posted", "compensation"];

/** The sort after a click on a column: the sorted column reverses; another column starts in its natural direction. */
export function toggleSort(current: SortState, key: SortKey): SortState {
  if (current.key === key) return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  return { key, direction: LARGEST_FIRST.includes(key) ? "desc" : "asc" };
}

/**
 * The first number in a salary text as the source words it: "EUR 70,000 - 90,000" is 70000,
 * "60k" is 60000, "€60.000" is 60000, "1.2M" is 1200000. A range such as "55-65k" shares its suffix, so it is
 * 55000. Undefined when the text holds no number.
 */
export function parseSalary(text: string): number | undefined {
  const found = /(\d[\d.,]*)(?:\s*([km])(?![a-z]))?(?:\s*[-–—]\s*\d[\d.,]*\s*([km])(?![a-z]))?/i.exec(text);
  if (!found) return undefined;
  const digits = (found[1] ?? "").replace(/[.,]+$/, "");
  let normalized: string;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(digits)) {
    normalized = digits.replace(/[.,]/g, "");
  } else if (digits.includes(".") && digits.includes(",")) {
    const decimal = digits.lastIndexOf(".") > digits.lastIndexOf(",") ? "." : ",";
    normalized = digits.replaceAll(decimal === "." ? "," : ".", "").replace(decimal, ".");
  } else {
    normalized = digits.replace(",", ".");
  }
  const value = Number.parseFloat(normalized);
  if (Number.isNaN(value)) return undefined;
  const suffix = (found[2] ?? found[3])?.toLowerCase();
  return suffix === "k" ? value * 1_000 : suffix === "m" ? value * 1_000_000 : value;
}

const WORK_MODEL_ORDER: Readonly<Record<WorkModel, number | undefined>> = {
  remote: 0,
  hybrid: 1,
  "on-site": 2,
  unknown: undefined,
};

type SortValue = string | number | undefined;

function valueOf(row: JobRow, key: SortKey): SortValue {
  switch (key) {
    case "company":
      return row.company;
    case "title":
      return row.title;
    case "locations":
      return row.locations[0];
    case "workModel":
      return WORK_MODEL_ORDER[row.workModel];
    case "posted":
      return row.postedOn;
    case "compensation":
      return row.compensation === undefined ? undefined : parseSalary(row.compensation);
    case "source":
      return row.source;
  }
}

const collators = new Map<string, Intl.Collator>();

/** The collator of a language, so that "Ärzte" sorts as German readers expect. */
function collatorFor(locale: string): Intl.Collator {
  let collator = collators.get(locale);
  if (!collator) {
    collator = new Intl.Collator(locale, { sensitivity: "base", numeric: true });
    collators.set(locale, collator);
  }
  return collator;
}

/**
 * The rows ordered by the column and direction. Rows without a value for the column come last in both
 * directions, and rows with equal values keep their order. Text sorts by the rules of `locale`.
 */
export function sortJobs(rows: readonly JobRow[], sort: SortState, locale = "en"): JobRow[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const collator = collatorFor(locale);
  const compareValues = (a: string | number, b: string | number): number =>
    typeof a === "number" && typeof b === "number" ? a - b : collator.compare(String(a), String(b));
  return rows
    .map((row) => ({ row, value: valueOf(row, sort.key) }))
    .sort((a, b) => {
      if (a.value === undefined || b.value === undefined) return a.value === b.value ? 0 : a.value === undefined ? 1 : -1;
      return sign * compareValues(a.value, b.value);
    })
    .map(({ row }) => row);
}
