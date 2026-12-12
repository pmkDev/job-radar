import { JobRadarError } from "./errors.js";
import { judgeHardConditions, regionsOfVariant, type HardCondition, type RankableJob } from "./hard-filters.js";
import type { ProfileVariant } from "./profile.js";
import { REGIONS, type RegionDefinition } from "./regions.js";

export { HARD_CONDITIONS, type HardCondition, type RankableJob } from "./hard-filters.js";

/** How many full texts one `rankJobs` run loads at most, unless `fullText.maxLoads` says otherwise. */
export const DEFAULT_MAX_TEXT_LOADS = 50;

/**
 * The matching pipeline: pure staged functions over postings and one role variant. Each stage takes the candidates
 * the previous one kept and returns the ones it keeps, and the result records what each stage did. Today there are two
 * stages, the hard filters and the full-text load; later stages (retrieval, fusion, rerank) are added to `STAGES` in
 * order and switched through `RankOptions.stages`, without changing the shape of the result.
 */

/** The stages, in the order they run. */
export const RANK_STAGES = ["hard-filters", "full-text"] as const;

export type RankStage = (typeof RANK_STAGES)[number];

/** Switches for the stages. A stage that is left out runs; `false` skips it and it passes every candidate on unchanged. */
export type RankStageSwitches = Partial<Record<RankStage, boolean>>;

/** Loads the full text of one posting, for example through the source's description request. A rejection means the text could not be loaded. */
export type TextLoader = (job: RankableJob) => Promise<string>;

export interface FullTextOptions {
  /** Called for postings that survived the hard filters and have no `descriptionText`; never for a posting that has one. */
  load: TextLoader;
  /**
   * The most texts one run loads, `DEFAULT_MAX_TEXT_LOADS` (50) by default; a whole number of 0 or more. Postings beyond
   * it are kept with their listing data and flagged with the reason `"over-limit"`, in the order given.
   */
  maxLoads?: number;
}

export interface RankOptions {
  stages?: RankStageSwitches;
  /** Without it the full-text stage has nothing to load with and does not run. */
  fullText?: FullTextOptions;
  /** The region definitions the variant's region ids refer to; the core's `REGIONS` by default. */
  regions?: readonly RegionDefinition[];
}

/** Why a posting that needed a full text has none: the run's limit was used up, or the loader failed. */
export type TextMissingReason = "over-limit" | "load-failed";

/** A job that a stage kept. */
export interface RankedJob {
  job: RankableJob;
  /**
   * The hard conditions the job could not be judged on, because it does not state the value or the value cannot be
   * read (an unreadable language, a title with no level, no salary text, a salary in another currency or period, ...).
   * The job is kept. Run `rankJobs` again once the full text is loaded: the unknowns are then judged on the text.
   */
  unknownConditions: HardCondition[];
  /** Set when the posting needed a full text and has none. The job is kept with its listing data. */
  textMissing?: TextMissingReason;
}

/** A job that a stage removed, with the condition that removed it. */
export interface DroppedJob {
  job: RankableJob;
  condition: HardCondition;
}

/** What one stage did. A stage that was switched off reports `ran: false`, `kept` equal to `received` and nothing dropped. */
export interface RankStageReport {
  stage: RankStage;
  ran: boolean;
  /** How many candidates the stage received. */
  received: number;
  /** How many it passed on. */
  kept: number;
  dropped: DroppedJob[];
  /** The kept jobs of this stage that needed a full text and have none, with the reason. */
  textMissing: { job: RankableJob; reason: TextMissingReason }[];
  /** How many full texts this stage loaded. */
  textLoaded: number;
}

export interface RankResult {
  variantId: string;
  /** The jobs that every stage kept, in the order given. */
  jobs: RankedJob[];
  /** One report per stage, in the order the stages run. */
  stages: RankStageReport[];
}

/** What a stage hands to the next one. */
type Candidate = RankedJob;

interface StageContext {
  variant: ProfileVariant;
  /** The definitions the variant's region ids refer to. */
  regionDefinitions: readonly RegionDefinition[];
  /** Whether the hard filters are on, so that stages that change what the filters read judge the jobs again. */
  hardFilters: boolean;
  fullText: FullTextOptions | undefined;
}

interface StageOutcome {
  kept: Candidate[];
  dropped: DroppedJob[];
  textLoaded?: number;
}

interface StageDefinition {
  id: RankStage;
  /** Whether the stage can run with these options; a stage that cannot is reported as not run. */
  available?(context: StageContext): boolean;
  run(candidates: readonly Candidate[], context: StageContext): Promise<StageOutcome>;
}

/** Drops a job when a hard condition of the variant fails on a known value; flags the conditions it cannot judge. */
const hardFilters: StageDefinition = {
  id: "hard-filters",
  async run(candidates, { variant, regionDefinitions }) {
    const regions = regionsOfVariant(variant, regionDefinitions);
    const kept: Candidate[] = [];
    const dropped: DroppedJob[] = [];
    for (const { job, unknownConditions } of candidates) {
      const verdict = judgeHardConditions(job, variant, regions);
      if (verdict.kept) kept.push({ job, unknownConditions: [...new Set([...unknownConditions, ...verdict.unknown])] });
      else dropped.push({ job, condition: verdict.failed });
    }
    return { kept, dropped };
  },
};

function maxLoadsOf({ maxLoads = DEFAULT_MAX_TEXT_LOADS }: FullTextOptions): number {
  if (!Number.isInteger(maxLoads) || maxLoads < 0) {
    throw new JobRadarError("INVALID_CONFIG", `The most full texts to load must be a whole number of 0 or more, not ${maxLoads}`);
  }
  return maxLoads;
}

/**
 * Loads the full text of the candidates that have none, up to the limit, then judges the jobs with a text again, as
 * the hard filters do not know what the text says before. A job that no longer passes is dropped; a job that could not
 * get its text stays with its listing data and is flagged.
 */
const fullText: StageDefinition = {
  id: "full-text",
  available: ({ fullText: options }) => options !== undefined,
  async run(candidates, { variant, regionDefinitions, hardFilters: judge, fullText: options }) {
    if (options === undefined) return { kept: [...candidates], dropped: [] };
    const limit = maxLoadsOf(options);
    const regions = judge ? regionsOfVariant(variant, regionDefinitions) : [];
    const kept: Candidate[] = [];
    const dropped: DroppedJob[] = [];
    let attempts = 0;
    let textLoaded = 0;
    for (const candidate of candidates) {
      if (candidate.job.descriptionText !== undefined) {
        kept.push(candidate);
        continue;
      }
      if (attempts >= limit) {
        kept.push({ ...candidate, textMissing: "over-limit" });
        continue;
      }
      attempts += 1;
      const text = await Promise.resolve()
        .then(() => options.load(candidate.job))
        .catch(() => undefined);
      if (text === undefined || text.trim() === "") {
        kept.push({ ...candidate, textMissing: "load-failed" });
        continue;
      }
      textLoaded += 1;
      const job = { ...candidate.job, descriptionText: text };
      if (!judge) {
        kept.push({ ...candidate, job });
        continue;
      }
      // What the first pass could not judge is judged on the text now, so the unknowns are replaced, not added to.
      const verdict = judgeHardConditions(job, variant, regions);
      if (verdict.kept) kept.push({ job, unknownConditions: verdict.unknown });
      else dropped.push({ job, condition: verdict.failed });
    }
    return { kept, dropped, textLoaded };
  },
};

const STAGES: readonly StageDefinition[] = [hardFilters, fullText];

/**
 * Ranks `jobs` for `variant`. Hard filters check the variant's conditions (region, work model, minimum salary, hours,
 * language of work, seniority, employment type) against known values only. A job that fails one is dropped and
 * reported with that condition; a job whose value is missing or unreadable is kept and flagged as unknown, never
 * dropped. A condition the variant does not state is not applied: a variant without a seniority wish applies no
 * seniority condition.
 *
 * Language comes from `descriptionText` only; a job without a full text has an unknown language. The filters first
 * run on the listing. With `options.fullText`, the postings that survived and have no `descriptionText` then get their
 * text from the loader, up to `maxLoads` (default `DEFAULT_MAX_TEXT_LOADS`) in the order given, and the filters run
 * again on every posting whose text arrived: language, hours and the other conditions are derived from the text, and
 * a posting that now clearly fails drops out. A posting beyond the limit, or whose text fails to load, is kept with
 * its listing data and carries `textMissing` (also listed in the stage report); a failed load never fails the run.
 *
 * Apart from the loader it is given, the function reads nothing but its arguments, and keeps the order of `jobs`. A region id of the variant
 * that no definition has throws a `JobRadarError` with the code `INVALID_CONFIG` when the hard filters run.
 */
export async function rankJobs(jobs: readonly RankableJob[], variant: ProfileVariant, options: RankOptions = {}): Promise<RankResult> {
  // Checked before any stage runs, so that a bad limit fails the call whatever the stages do.
  if (options.fullText !== undefined) maxLoadsOf(options.fullText);
  const context: StageContext = {
    variant,
    regionDefinitions: options.regions ?? REGIONS,
    hardFilters: options.stages?.["hard-filters"] !== false,
    fullText: options.fullText,
  };
  let candidates: Candidate[] = jobs.map((job) => ({ job, unknownConditions: [] }));
  const stages: RankStageReport[] = [];
  for (const stage of STAGES) {
    const received = candidates.length;
    if (options.stages?.[stage.id] === false || stage.available?.(context) === false) {
      stages.push({ stage: stage.id, ran: false, received, kept: received, dropped: [], textMissing: [], textLoaded: 0 });
      continue;
    }
    const outcome = await stage.run(candidates, context);
    candidates = outcome.kept;
    const textMissing = candidates.flatMap(({ job, textMissing: reason }) => (reason === undefined ? [] : [{ job, reason }]));
    stages.push({ stage: stage.id, ran: true, received, kept: candidates.length, dropped: outcome.dropped, textMissing, textLoaded: outcome.textLoaded ?? 0 });
  }
  return { variantId: variant.id, jobs: candidates, stages };
}
