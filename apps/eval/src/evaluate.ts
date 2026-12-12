import {
  DEFAULT_BM25_B,
  DEFAULT_BM25_K1,
  DEFAULT_BEST_CHUNKS,
  DEFAULT_CHUNKING,
  DEFAULT_QUERY_BUILDER,
  JobRadarError,
  memoryVectorStore,
  rankJobs,
  type Bm25Parameters,
  type ChunkingOptions,
  type Embedder,
  type LabelDataset,
  type PostingSnapshot,
  type Profile,
  type QueryBuilderName,
  type RankableJob,
  type RankOptions,
} from "@job-radar/core";
import { fakeHashingEmbedder } from "./fake-embedder.js";
import { clearlyFittingMissing, isClearlyFitting, isInteresting, meanOf, ndcgAtK, precisionAtK, recallAtK, reciprocalRank, type Judgments } from "./metrics.js";

/**
 * The stages the runner can measure: BM25 alone over every rated posting, or the hard filters first and then BM25;
 * and the same two with the dense stage (embedding similarity of the best chunks) in place of BM25.
 */
export const EVAL_STAGES = ["bm25", "hard-filters+bm25", "dense", "hard-filters+dense"] as const;

export type EvalStage = (typeof EVAL_STAGES)[number];

/** The K of each metric. MRR has none. */
export interface EvalKs {
  recall: number;
  precision: number;
  ndcg: number;
}

/** The spec's defaults: Recall@100, Precision@20, nDCG@20. */
export const DEFAULT_KS: EvalKs = { recall: 100, precision: 20, ndcg: 20 };

/**
 * The success target of a variant: at least half of its top 20 are rated interesting, and no clearly fitting posting
 * is missing from its top 100. Fixed, whatever K the metrics are reported at.
 */
export const SUCCESS_TARGET = { topK: 20, minInterestingShare: 0.5, clearlyFittingWithin: 100 } as const;

/** Whether a stage ranks with the dense stage instead of BM25. */
export const isDenseStage = (stage: EvalStage): boolean => stage === "dense" || stage === "hard-filters+dense";

/** The settings of the dense stage that a run can vary. */
export interface DenseSettings {
  chunking?: ChunkingOptions;
  bestChunks?: number;
}

export interface EvalOptions {
  stage: EvalStage;
  ks?: EvalKs;
  /** The query builder of the lexical stage; the core's default when left out. */
  queryBuilder?: QueryBuilderName;
  bm25?: Bm25Parameters;
  /** For the dense stages; the core's defaults when left out. */
  dense?: DenseSettings;
  /** The embedding model of the dense stages; the runner's fake hashing model when left out (real providers come later). */
  embedder?: Embedder;
}

/** The four metrics of one variant. Recall and nDCG are undefined when the variant has no posting rated high enough. */
export interface Metrics {
  recall: number | undefined;
  precision: number;
  ndcg: number | undefined;
  /** The reciprocal rank of the variant; the mean over variants is the MRR. */
  mrr: number;
}

export const METRIC_NAMES = ["recall", "precision", "ndcg", "mrr"] as const;

export interface TargetResult {
  /** Interesting postings among the top 20, divided by 20. */
  interestingShare: number;
  /** How many postings rated 3 are not in the top 100. */
  clearlyFittingMissing: number;
  met: boolean;
}

export interface VariantResult {
  variantId: string;
  /** Postings rated for the variant, and how many of them are rated interesting and clearly fitting. */
  postings: number;
  interesting: number;
  clearlyFitting: number;
  metrics: Metrics;
  target: TargetResult;
}

export interface EvalResult {
  stage: EvalStage;
  ks: EvalKs;
  queryBuilder: QueryBuilderName;
  bm25: { k1: number; b: number };
  /** Set for the dense stages: the model and the settings the ranking was made with. */
  dense?: { embeddingModel: string; chunkSize: number; chunkOverlap: number; bestChunks: number };
  variants: VariantResult[];
  /** The mean of every metric over the variants (the mean of the reciprocal ranks is the MRR). */
  mean: Metrics;
  /** Variants of the profile that the dataset has no rating for. */
  unratedVariants: string[];
}

const jobOf = ({ text, sourceId, url, ...rest }: PostingSnapshot): RankableJob => ({ ...rest, source: sourceId, url: url ?? "", descriptionText: text });

/** Ranks the postings rated for every variant of the dataset with the stage and measures the ranking against the ratings. */
export async function evaluateDataset(dataset: LabelDataset, profile: Profile, options: EvalOptions): Promise<EvalResult> {
  const ks = options.ks ?? DEFAULT_KS;
  const queryBuilder = options.queryBuilder ?? DEFAULT_QUERY_BUILDER;
  const rated = new Map<string, typeof dataset.labels>();
  for (const label of dataset.labels) {
    const list = rated.get(label.variantId);
    if (list === undefined) rated.set(label.variantId, [label]);
    else list.push(label);
  }
  for (const variantId of rated.keys()) {
    if (!profile.variants.some((variant) => variant.id === variantId)) {
      throw new JobRadarError("INVALID_CONFIG", `The dataset rates the variant "${variantId}", which the profile does not have`);
    }
  }
  const dense = isDenseStage(options.stage);
  const embedder = options.embedder ?? fakeHashingEmbedder();
  const chunking = options.dense?.chunking ?? DEFAULT_CHUNKING;
  const bestChunks = options.dense?.bestChunks ?? DEFAULT_BEST_CHUNKS;
  // One store for the whole run: a posting rated for several variants is embedded once.
  const store = memoryVectorStore();
  const rankOptions: RankOptions = {
    stages: options.stage.startsWith("hard-filters") ? {} : { "hard-filters": false },
    ...(dense ? { dense: { embedder, store, chunking, bestChunks, queryBuilder, master: profile.master } } : { bm25: { ...options.bm25, queryBuilder, master: profile.master } }),
  };
  const variants: VariantResult[] = [];
  for (const variant of profile.variants) {
    const labels = rated.get(variant.id);
    if (labels === undefined) continue;
    const judgments: Judgments = new Map(labels.map((label) => [label.snapshot.id, label.rating]));
    const result = await rankJobs(labels.map((label) => jobOf(label.snapshot)), variant, rankOptions);
    const ranking = result.jobs.map((entry) => entry.job.id);
    const share = precisionAtK(ranking, judgments, SUCCESS_TARGET.topK);
    const missing = clearlyFittingMissing(ranking, judgments, SUCCESS_TARGET.clearlyFittingWithin).length;
    variants.push({
      variantId: variant.id,
      postings: judgments.size,
      interesting: labels.filter((label) => isInteresting(label.rating)).length,
      clearlyFitting: labels.filter((label) => isClearlyFitting(label.rating)).length,
      metrics: {
        recall: recallAtK(ranking, judgments, ks.recall),
        precision: precisionAtK(ranking, judgments, ks.precision),
        ndcg: ndcgAtK(ranking, judgments, ks.ndcg),
        mrr: reciprocalRank(ranking, judgments),
      },
      target: { interestingShare: share, clearlyFittingMissing: missing, met: share >= SUCCESS_TARGET.minInterestingShare && missing === 0 },
    });
  }
  const mean = (pick: (metrics: Metrics) => number | undefined): number | undefined => meanOf(variants.map(({ metrics }) => pick(metrics)));
  return {
    stage: options.stage,
    ks,
    queryBuilder,
    bm25: { k1: options.bm25?.k1 ?? DEFAULT_BM25_K1, b: options.bm25?.b ?? DEFAULT_BM25_B },
    ...(dense ? { dense: { embeddingModel: embedder.model, chunkSize: chunking.size, chunkOverlap: chunking.overlap, bestChunks } } : {}),
    variants,
    mean: { recall: mean((m) => m.recall), precision: mean((m) => m.precision) ?? 0, ndcg: mean((m) => m.ndcg), mrr: mean((m) => m.mrr) ?? 0 },
    unratedVariants: profile.variants.filter((variant) => !rated.has(variant.id)).map((variant) => variant.id),
  };
}
