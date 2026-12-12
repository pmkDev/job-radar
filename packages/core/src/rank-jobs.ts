import { judgeHardConditions, regionsOfVariant, type HardCondition, type RankableJob } from "./hard-filters.js";
import type { ProfileVariant } from "./profile.js";
import { REGIONS, type RegionDefinition } from "./regions.js";

export { HARD_CONDITIONS, type HardCondition, type RankableJob } from "./hard-filters.js";

/**
 * The matching pipeline: pure staged functions over postings and one role variant. Each stage takes the candidates
 * the previous one kept and returns the ones it keeps, and the result records what each stage did. Today there is one
 * stage, the hard filters; later stages (full-text load, retrieval, fusion, rerank) are added to `STAGES` in order and
 * switched through `RankOptions.stages`, without changing the shape of the result.
 */

/** The stages, in the order they run. */
export const RANK_STAGES = ["hard-filters"] as const;

export type RankStage = (typeof RANK_STAGES)[number];

/** Switches for the stages. A stage that is left out runs; `false` skips it and it passes every candidate on unchanged. */
export type RankStageSwitches = Partial<Record<RankStage, boolean>>;

export interface RankOptions {
  stages?: RankStageSwitches;
  /** The region definitions the variant's region ids refer to; the core's `REGIONS` by default. */
  regions?: readonly RegionDefinition[];
}

/** A job that a stage kept. */
export interface RankedJob {
  job: RankableJob;
  /**
   * The hard conditions the job could not be judged on, because it does not state the value or the value cannot be
   * read (an unreadable language, a title with no level, no salary text, a salary in another currency or period, ...).
   * The job is kept. Run `rankJobs` again once the full text is loaded: the unknowns are then judged on the text.
   */
  unknownConditions: HardCondition[];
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
}

interface StageOutcome {
  kept: Candidate[];
  dropped: DroppedJob[];
}

interface StageDefinition {
  id: RankStage;
  run(candidates: readonly Candidate[], context: StageContext): StageOutcome;
}

/** Drops a job when a hard condition of the variant fails on a known value; flags the conditions it cannot judge. */
const hardFilters: StageDefinition = {
  id: "hard-filters",
  run(candidates, { variant, regionDefinitions }) {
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

const STAGES: readonly StageDefinition[] = [hardFilters];

/**
 * Ranks `jobs` for `variant`. Hard filters check the variant's conditions (region, work model, minimum salary, hours,
 * language of work, seniority, employment type) against known values only. A job that fails one is dropped and
 * reported with that condition; a job whose value is missing or unreadable is kept and flagged as unknown, never
 * dropped. A condition the variant does not state is not applied: a variant without a seniority wish applies no
 * seniority condition.
 *
 * Language comes from `descriptionText` only; a job without a full text has an unknown language. Before the full text
 * is loaded the filters run on the listing, and they run again on the loaded texts.
 *
 * The function is pure: it reads nothing but its arguments, and keeps the order of `jobs`. A region id of the variant
 * that no definition has throws a `JobRadarError` with the code `INVALID_CONFIG` when the hard filters run.
 */
export function rankJobs(jobs: readonly RankableJob[], variant: ProfileVariant, options: RankOptions = {}): RankResult {
  const context: StageContext = { variant, regionDefinitions: options.regions ?? REGIONS };
  let candidates: Candidate[] = jobs.map((job) => ({ job, unknownConditions: [] }));
  const stages: RankStageReport[] = [];
  for (const stage of STAGES) {
    const received = candidates.length;
    if (options.stages?.[stage.id] === false) {
      stages.push({ stage: stage.id, ran: false, received, kept: received, dropped: [] });
      continue;
    }
    const outcome = stage.run(candidates, context);
    candidates = outcome.kept;
    stages.push({ stage: stage.id, ran: true, received, kept: candidates.length, dropped: outcome.dropped });
  }
  return { variantId: variant.id, jobs: candidates, stages };
}
