import {
  DEFAULT_BEST_CHUNKS,
  DEFAULT_CHUNKING,
  DEFAULT_FUSION_CONSTANT,
  DEFAULT_QUERY_BUILDER,
  JobRadarError,
  memoryVectorStore,
  POSITIVE_OUTCOMES,
  rankJobs,
  type OutcomeClass,
  type OutcomeDataset,
  type OutcomeEntry,
  type Profile,
  type RankableJob,
  type RankedJob,
} from "@job-radar/core";
import { fakeHashingEmbedder } from "./fake-embedder.js";

/** The stages whose ranking is compared with the outcomes. The reranked stage is left out: its fake reranker reads the ratings, which applications do not have. */
export const OUTCOME_STAGES = ["bm25", "dense", "fused"] as const;

export type OutcomeStage = (typeof OUTCOME_STAGES)[number];

/** Below this many scored applications the numbers are anecdotes; the report says so. */
export const MIN_OUTCOME_SAMPLE = 30;

/** One outcome class in one stage: how many applications, and where their postings were placed on average (1 = top of the ranking, 0 = bottom); undefined for an empty class. */
export interface ClassPlace {
  n: number;
  meanPlace: number | undefined;
}

/**
 * How often a posting of a positive outcome (offer or invitation) was placed above a posting of a negative one
 * (rejection or no answer) of the same variant: the pairs, the pairs the positive one won, and their share (undefined without pairs).
 */
export interface OutcomeSeparation {
  pairs: number;
  wins: number;
  share: number | undefined;
}

export interface OutcomeStageScores {
  stage: OutcomeStage;
  classes: Record<OutcomeClass, ClassPlace>;
  separation: OutcomeSeparation;
}

export interface OutcomeVariantSize {
  variantId: string;
  /** Applications with an outcome for the variant. */
  n: number;
  /** Whether the variant was ranked: it needs at least two applications to have places to compare. */
  scored: boolean;
}

export interface OutcomeReport {
  /** The applications that were scored: those of variants with at least two outcomes. */
  sample: number;
  variants: OutcomeVariantSize[];
  /** Scored applications whose posting has no text. */
  withoutText: number;
  stages: OutcomeStageScores[];
}

const jobOf = ({ text, sourceId, url, ...rest }: OutcomeEntry["snapshot"]): RankableJob => ({ ...rest, source: sourceId, url: url ?? "", descriptionText: text });

/** The place of each entry in `0..1` (1 = first): a ranking that misses an entry puts it after all it holds. */
function placesOf(ids: readonly string[], ranked: readonly string[]): Map<string, number> {
  const order = [...ranked, ...ids.filter((id) => !ranked.includes(id))];
  return new Map(order.map((id, index) => [id, order.length < 2 ? 0.5 : 1 - index / (order.length - 1)]));
}

const rankedIds = (jobs: readonly RankedJob[], rankOf: (job: RankedJob) => number | undefined): string[] =>
  jobs.flatMap((job) => {
    const rank = rankOf(job);
    return rank === undefined ? [] : [{ id: job.job.id, rank }];
  }).sort((a, z) => a.rank - z.rank).map(({ id }) => id);

const isPositive = (outcome: OutcomeClass): boolean => POSITIVE_OUTCOMES.includes(outcome);

/**
 * Ranks the postings of each variant's applications with BM25, the dense stage and their fusion (the fake hashing model
 * and no hard filters, as the label evaluation does), and relates the place each posting got to what became of the
 * application. The outcome decides nothing about the ranking; it is only read afterwards. Throws `INVALID_CONFIG` for an outcome of a variant the profile does not have.
 */
export async function evaluateOutcomes(dataset: OutcomeDataset, profile: Profile): Promise<OutcomeReport> {
  const byVariant = new Map<string, OutcomeEntry[]>();
  for (const entry of dataset.outcomes) {
    if (!profile.variants.some((variant) => variant.id === entry.variantId)) {
      throw new JobRadarError("INVALID_CONFIG", `The outcomes name the variant "${entry.variantId}", which the profile does not have`);
    }
    byVariant.set(entry.variantId, [...(byVariant.get(entry.variantId) ?? []), entry]);
  }
  const embedder = fakeHashingEmbedder();
  const store = memoryVectorStore();
  const places: Record<OutcomeStage, Array<{ outcome: OutcomeClass; place: number; variantId: string }>> = { bm25: [], dense: [], fused: [] };
  const variants: OutcomeVariantSize[] = [];
  let withoutText = 0;
  for (const variant of profile.variants) {
    const entries = byVariant.get(variant.id);
    if (entries === undefined) continue;
    const scored = entries.length >= 2;
    variants.push({ variantId: variant.id, n: entries.length, scored });
    if (!scored) continue;
    withoutText += entries.filter((entry) => entry.snapshot.text.trim() === "").length;
    const jobs = entries.map((entry) => jobOf(entry.snapshot));
    const ids = jobs.map((job) => job.id);
    const queryBuilder = DEFAULT_QUERY_BUILDER;
    const result = await rankJobs(jobs, variant, {
      stages: { "hard-filters": false },
      bm25: { queryBuilder, master: profile.master },
      dense: { embedder, store, chunking: DEFAULT_CHUNKING, bestChunks: DEFAULT_BEST_CHUNKS, queryBuilder, master: profile.master },
      fusion: { constant: DEFAULT_FUSION_CONSTANT },
    });
    const rankings: Record<OutcomeStage, string[]> = {
      bm25: rankedIds(result.jobs, (job) => job.lexical?.rank),
      dense: rankedIds(result.jobs, (job) => job.dense?.rank),
      fused: rankedIds(result.jobs, (job) => job.fused?.rank),
    };
    for (const stage of OUTCOME_STAGES) {
      const place = placesOf(ids, rankings[stage]);
      for (const entry of entries) places[stage].push({ outcome: entry.outcome, place: place.get(entry.snapshot.id) ?? 0, variantId: variant.id });
    }
  }
  return {
    sample: places.bm25.length,
    variants,
    withoutText,
    stages: OUTCOME_STAGES.map((stage) => ({ stage, classes: classPlaces(places[stage]), separation: separationOf(places[stage]) })),
  };
}

function classPlaces(scored: ReadonlyArray<{ outcome: OutcomeClass; place: number }>): Record<OutcomeClass, ClassPlace> {
  const entry = (outcome: OutcomeClass): ClassPlace => {
    const own = scored.filter((item) => item.outcome === outcome);
    return { n: own.length, meanPlace: own.length === 0 ? undefined : own.reduce((sum, item) => sum + item.place, 0) / own.length };
  };
  return { offer: entry("offer"), invited: entry("invited"), rejected: entry("rejected"), "no-answer": entry("no-answer") };
}

function separationOf(scored: ReadonlyArray<{ outcome: OutcomeClass; place: number; variantId: string }>): OutcomeSeparation {
  let pairs = 0;
  let wins = 0;
  for (const positive of scored.filter((item) => isPositive(item.outcome))) {
    for (const negative of scored.filter((item) => item.variantId === positive.variantId && !isPositive(item.outcome))) {
      pairs += 1;
      if (positive.place > negative.place) wins += 1;
    }
  }
  return { pairs, wins, share: pairs === 0 ? undefined : wins / pairs };
}
