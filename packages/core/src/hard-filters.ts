import { parseCompensation } from "./compensation.js";
import { JobRadarError } from "./errors.js";
import { postingHours, postingLanguage, postingSeniority, type PostingHours, type Seniority } from "./posting-facts.js";
import type { JobSummary } from "./posting.js";
import type { EmploymentType, HoursWish, MinimumSalary, ProfileVariant, SeniorityLevel } from "./profile.js";
import { inRegion, namesPlace, REGIONS, type RegionDefinition } from "./regions.js";
import { foldText } from "./text.js";

/** A job as the hard filters read it: the listing fields, and the full text once it is loaded. */
export type RankableJob = JobSummary & { descriptionText?: string };

/** The hard conditions of a variant, as named in results. */
export const HARD_CONDITIONS = ["region", "work-model", "minimum-salary", "hours", "language-of-work", "seniority", "employment-type"] as const;

export type HardCondition = (typeof HARD_CONDITIONS)[number];

/** `met` and `failed` rest on known values only; `unknown` means the posting does not state what the condition needs. */
type Outcome = "met" | "unknown" | "failed";

/** What the filters of one variant are: the evaluation of one job reports the unknown conditions or the first failed one. */
export type HardFilterVerdict = { kept: true; unknown: HardCondition[] } | { kept: false; failed: HardCondition };

/** Combines outcomes: any failure fails, otherwise any unknown is unknown. */
function worst(outcomes: readonly Outcome[]): Outcome {
  if (outcomes.includes("failed")) return "failed";
  return outcomes.includes("unknown") ? "unknown" : "met";
}

function regionOutcome(job: RankableJob, regions: readonly RegionDefinition[]): Outcome {
  if (regions.some((region) => inRegion(job, region))) return "met";
  // A job that names no place (no location, or only "Remote") that a region does not admit says nothing about where it is.
  return namesPlace(job) ? "failed" : "unknown";
}

function workModelOutcome(job: RankableJob, wanted: readonly string[]): Outcome {
  if (job.workModel === "unknown") return "unknown";
  return wanted.includes(job.workModel) ? "met" : "failed";
}

/**
 * The floor is compared with the posting's range only when currency and period are the same; nothing is converted.
 * The posting fails only when its upper end is below the floor. A range that only has a lower end below the floor
 * ("from 40,000") is unknown, because its upper end is not stated.
 */
function salaryOutcome(job: RankableJob, floor: MinimumSalary): Outcome {
  // The listing's compensation wins; only a listing that gave none is read from the full text, once it is loaded.
  const stated = job.compensation ?? job.descriptionText;
  if (stated === undefined) return "unknown";
  const pay = parseCompensation(stated);
  if (pay.kind !== "known" || pay.currency !== floor.currency.toUpperCase() || pay.period !== floor.period) return "unknown";
  if (pay.max !== undefined) return pay.max >= floor.amount ? "met" : "failed";
  return pay.min !== undefined && pay.min >= floor.amount ? "met" : "unknown";
}

/** The text hours and employment type are read from: the source's own employment type and the full text, when there is one. */
function hoursOf(job: RankableJob): PostingHours {
  return postingHours([job.employmentType, job.descriptionText].filter((part) => part !== undefined && part !== "").join("\n"));
}

/** Whether a wish asks anything about hours; `partTime: true` only says that part-time is welcome and asks for nothing. */
function asksForHours(wish: HoursWish): boolean {
  return wish.partTime === false || wish.hoursPerWeek !== undefined;
}

const FULL_TIME_HOURS = { min: 35, max: 42 } as const;

/** A full-time wish (35 to 42 hours) is met by any full-time hour count in that range: 38 hours satisfy a wish for 40. */
function nearFullTime(offered: number, wished: number): boolean {
  const inRange = (hours: number) => hours >= FULL_TIME_HOURS.min && hours <= FULL_TIME_HOURS.max;
  return inRange(offered) && inRange(wished);
}

/**
 * `partTime: false` asks for full-time: a part-time posting fails, a posting with no readable kind is unknown.
 * `hoursPerWeek` is the weekly hours wished: a posting that states weekly hours fails only when its upper end is below
 * them (it offers less than wished) and it does not also offer full-time; hours above the wish are kept, and a posting
 * that states no weekly hours is unknown.
 */
function hoursOutcome(job: RankableJob, wish: HoursWish): Outcome {
  const facts = hoursOf(job);
  const outcomes: Outcome[] = [];
  if (wish.partTime === false) {
    outcomes.push(facts.kind === "unknown" ? "unknown" : facts.kind === "part-time" ? "failed" : "met");
  }
  if (wish.hoursPerWeek !== undefined) {
    const offered = facts.weeklyHours?.max;
    // A posting that offers full-time as well ("Vollzeit oder Teilzeit mit 30 Stunden") states its part-time hours, not its limit.
    if (offered === undefined) outcomes.push("unknown");
    else outcomes.push(offered >= wish.hoursPerWeek || nearFullTime(offered, wish.hoursPerWeek) ? "met" : facts.kind === "flexible" ? "unknown" : "failed");
  }
  return worst(outcomes);
}

/** The language comes from the text only; without a full text, or when the text does not name one, it is unknown. */
function languageOutcome(job: RankableJob, wanted: readonly string[]): Outcome {
  // Only German and English can be told apart; a wish for other languages only cannot be judged on the text.
  if (!wanted.some((code) => code === "de" || code === "en")) return "unknown";
  const language = job.descriptionText === undefined ? "unknown" : postingLanguage(job.descriptionText);
  if (language === "unknown") return "unknown";
  return wanted.includes(language) ? "met" : "failed";
}

/**
 * The level the title names; a title with none falls back to the headline of the full text (its first non-empty line),
 * not the whole text, where "senior colleagues" or "junior developers" name other people.
 */
function seniorityOf(job: RankableJob): Seniority {
  const fromTitle = postingSeniority(job.title);
  if (fromTitle !== "unknown" || job.descriptionText === undefined) return fromTitle;
  const headline = job.descriptionText.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  return postingSeniority(headline);
}

/** The level the title names against the wish. `intern` is no wished level; `lead` also satisfies a wish for `principal`. */
function seniorityOutcome(job: RankableJob, wanted: readonly SeniorityLevel[]): Outcome {
  const level = seniorityOf(job);
  if (level === "unknown") return "unknown";
  if (level === "intern") return "failed";
  const fits = level === "lead" ? wanted.includes("lead") || wanted.includes("principal") : wanted.includes(level);
  return fits ? "met" : "failed";
}

const EMPLOYMENT_WORDS: readonly [EmploymentType, RegExp][] = [
  ["full-time", /(?<![a-z])(?:full[ _-]?time|vollzeit)(?![a-z])/],
  ["part-time", /(?<![a-z])(?:part[ _-]?time|teilzeit)(?![a-z])/],
  ["contract", /(?<![a-z])(?:contract(?:or)?|werkvertrag)(?![a-z])/],
  ["freelance", /(?<![a-z])(?:freelance(?:r)?|freiberuf\w*|self[ -]employed)(?![a-z])/],
  ["internship", /(?<![a-z])(?:intern(?:ship)?|praktikum|werkstudent\w*|working student)(?![a-z])/],
  ["temporary", /(?<![a-z])(?:temporary|temp|befristet\w*|fixed[ -]term)(?![a-z])/],
];

/**
 * The employment types a job states: the words of the source's employment type; without a recognised one, the kind
 * of working time its text states (full-time, part-time, or both for a flexible posting).
 */
function employmentTypesOf(job: RankableJob): EmploymentType[] {
  // "Permanent contract" and "fixed-term contract" name the length of the employment, not a contract job.
  const folded = foldText(job.employmentType ?? "").replace(/(permanent|unbefristet\w*|fixed[ -]term|befristet\w*)\s+(?:contract|vertrag)\w*/g, "$1");
  const stated = EMPLOYMENT_WORDS.filter(([, pattern]) => pattern.test(folded)).map(([type]) => type);
  if (stated.length > 0) return stated;
  const { kind } = hoursOf(job);
  if (kind === "full-time" || kind === "part-time") return [kind];
  return kind === "flexible" ? ["full-time", "part-time"] : [];
}

function employmentTypeOutcome(job: RankableJob, wanted: readonly EmploymentType[]): Outcome {
  const types = employmentTypesOf(job);
  if (types.length === 0) return "unknown";
  return types.some((type) => wanted.includes(type)) ? "met" : "failed";
}

/** The regions a variant names, as definitions; an id that no definition has is a configuration error, not a reason to keep or drop. */
export function regionsOfVariant(variant: ProfileVariant, definitions: readonly RegionDefinition[] = REGIONS): RegionDefinition[] {
  return (variant.conditions.regions ?? []).map((id) => {
    const region = definitions.find((definition) => definition.id === id);
    if (region === undefined) throw new JobRadarError("INVALID_CONFIG", `Variant "${variant.id}" names the unknown region "${id}"`);
    return region;
  });
}

/**
 * Judges one job against the hard conditions of a variant, on known values only. A condition the variant leaves out
 * (or leaves empty) is not applied. A failed condition drops the job (the first one, in the order of `HARD_CONDITIONS`);
 * a value the posting does not state or the filters cannot read keeps the job and lists the condition as unknown.
 */
export function judgeHardConditions(job: RankableJob, variant: ProfileVariant, regions: readonly RegionDefinition[]): HardFilterVerdict {
  const { conditions } = variant;
  const checks: [HardCondition, Outcome][] = [];
  if (regions.length > 0) checks.push(["region", regionOutcome(job, regions)]);
  if (conditions.workModels !== undefined && conditions.workModels.length > 0) checks.push(["work-model", workModelOutcome(job, conditions.workModels)]);
  if (conditions.minimumSalary !== undefined) checks.push(["minimum-salary", salaryOutcome(job, conditions.minimumSalary)]);
  if (conditions.hours !== undefined && asksForHours(conditions.hours)) checks.push(["hours", hoursOutcome(job, conditions.hours)]);
  if (conditions.languagesOfWork !== undefined && conditions.languagesOfWork.length > 0) checks.push(["language-of-work", languageOutcome(job, conditions.languagesOfWork)]);
  if (variant.seniority !== undefined && variant.seniority.length > 0) checks.push(["seniority", seniorityOutcome(job, variant.seniority)]);
  if (conditions.employmentTypes !== undefined && conditions.employmentTypes.length > 0) checks.push(["employment-type", employmentTypeOutcome(job, conditions.employmentTypes)]);
  const failed = checks.find(([, outcome]) => outcome === "failed");
  if (failed !== undefined) return { kept: false, failed: failed[0] };
  return { kept: true, unknown: checks.filter(([, outcome]) => outcome === "unknown").map(([condition]) => condition) };
}
