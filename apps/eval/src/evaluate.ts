import {
  DEFAULT_BM25_B,
  DEFAULT_BM25_K1,
  DEFAULT_BEST_CHUNKS,
  DEFAULT_CHUNKING,
  DEFAULT_FUSION_CONSTANT,
  DEFAULT_QUERY_BUILDER,
  coverageOfTop,
  JobRadarError,
  memoryVectorStore,
  rankJobs,
  RERANKING_PROMPT_VERSION,
  instrumentAiProvider,
  type AiProvider,
  type AiTelemetrySink,
  type RerankRun,
  type Bm25Parameters,
  type ChunkingOptions,
  type Coverage,
  type Embedder,
  type LabelDataset,
  type PostingSnapshot,
  type Profile,
  type QueryBuilderName,
  type RankableJob,
  type RankOptions,
} from "@job-radar/core";
import type { ModelTransport } from "./eval-provider.js";
import { fakeHashingEmbedder } from "./fake-embedder.js";
import { FAKE_RERANKER_MODEL, fakeRerankerProvider } from "./fake-reranker.js";
import { clearlyFittingMissing, isClearlyFitting, isInteresting, meanOf, ndcgAtK, precisionAtK, recallAtK, reciprocalRank, type Judgments } from "./metrics.js";

/**
 * The stages the runner can measure: BM25 alone over every rated posting, or the hard filters first and then BM25;
 * the same two with the dense stage (embedding similarity of the best chunks) in place of BM25; and the same two with
 * the fusion of both rankings (Reciprocal Rank Fusion), which also reports BM25 and dense apart from the same run; and
 * the same two with the reranking of the fused top by the fake reranker, which also reports the three rankings it builds on.
 */
export const EVAL_STAGES = ["bm25", "hard-filters+bm25", "dense", "hard-filters+dense", "fused", "hard-filters+fused", "reranked", "hard-filters+reranked"] as const;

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

/** Whether a stage ranks with the fusion of BM25 and dense (the reranked stages rerank that fusion). */
export const isFusedStage = (stage: EvalStage): boolean => stage === "fused" || stage === "hard-filters+fused" || isRerankedStage(stage);

/** Whether a stage reranks the fused ranking with the fake reranker. */
export const isRerankedStage = (stage: EvalStage): boolean => stage === "reranked" || stage === "hard-filters+reranked";

/** Whether a stage of a run used a real model or the runner's fake one. */
export type ModelKind = "real" | "fake";

/** What the run says about a stage that uses a model: whether it ran a real or the fake one, and which. */
export interface StageModel {
  stage: "dense" | "reranking";
  kind: ModelKind;
  /** The provider (`anthropic`, `gemini`, `ollama`, `browser`), or `fake`. */
  provider: string;
  /** The model's pinned id; for a browser model its id and the first 12 digits of its commit. */
  model: string;
  /** How the stage reached the model: over the API, through Claude Code, locally, or the fake model. */
  transport: ModelTransport;
}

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
  /** For the fused stages; the core's default constant when left out. */
  fusion?: { constant: number };
  /** The embedding model of the dense stages; the runner's fake hashing model when left out. */
  embedder?: Embedder;
  /** Whether `embedder` is real or fake, and the provider behind it; a model whose name starts with `fake-` is fake, any other is real. */
  embedderKind?: ModelKind;
  embedderProvider?: string;
  /**
   * The reranker of the reranked stages; the runner's fake reranker, which reads the ratings, when left out. The
   * provider is used as given: the caller wraps it for telemetry and the cost ceiling.
   */
  reranker?: { provider: AiProvider; model: string; providerId: string; transport?: "api" | "claude-code" };
  /** Called after each variant is ranked; it throws to stop the run (the cost ceiling does, because a stage swallows a refused request). */
  abortCheck?: () => void;
  /** Receives one record per AI call of the run (the fake reranker's requests); nothing is recorded when left out. */
  telemetry?: AiTelemetrySink;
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
  /** How many of the top 20 places of the ranking hold a rated posting. Only rated postings are ranked here, so a variant with fewer than 20 rated postings cannot reach 20: the figure says how much of the top the measurement covers. */
  coverage: Coverage;
}

/** The rankings a fused run measures side by side: the two it fuses and their fusion; a reranked run adds the reranking of the fusion. */
export const FUSED_RANKINGS = ["bm25", "dense", "fused", "reranked"] as const;

export type FusedRanking = (typeof FUSED_RANKINGS)[number];

/** The metrics of one ranking of a fused run, per variant and as the mean over the variants. */
export interface RankingMetrics {
  ranking: FusedRanking;
  variants: VariantResult[];
  mean: Metrics;
}

export interface EvalResult {
  stage: EvalStage;
  ks: EvalKs;
  queryBuilder: QueryBuilderName;
  bm25: { k1: number; b: number };
  /** Set for the fused stages: the constant of the Reciprocal Rank Fusion. */
  fusion?: { constant: number };
  /** Set for the reranked stages: the prompt version and the model of the reranker, with how many requests it took over all variants. */
  reranking?: { promptVersion: string; model: string; sent: number; batches: number; failedBatches: number; repairedBatches: number };
  /** Set for the dense and fused stages: the model and the settings the ranking was made with. */
  dense?: { embeddingModel: string; chunkSize: number; chunkOverlap: number; bestChunks: number };
  /** The stages of the run that use a model, each marked real or fake. Empty for BM25 alone. */
  models: StageModel[];
  /** The variants measured with the stage's own ranking (for a fused stage, the fused one). */
  variants: VariantResult[];
  /** The mean of every metric over the variants (the mean of the reciprocal ranks is the MRR). */
  mean: Metrics;
  /** Set for the fused stages: BM25, dense and fused (and for the reranked stages the reranked ranking) measured on the same postings, side by side. `variants` and `mean` are the stage's own entry: fused, or reranked. */
  rankings?: RankingMetrics[];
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
  const fused = isFusedStage(options.stage);
  const reranked = isRerankedStage(options.stage);
  const dense = isDenseStage(options.stage) || fused;
  const lexical = !isDenseStage(options.stage);
  const embedder = options.embedder ?? fakeHashingEmbedder();
  const chunking = options.dense?.chunking ?? DEFAULT_CHUNKING;
  const bestChunks = options.dense?.bestChunks ?? DEFAULT_BEST_CHUNKS;
  const fusionConstant = options.fusion?.constant ?? DEFAULT_FUSION_CONSTANT;
  // One store for the whole run: a posting rated for several variants is embedded once.
  const store = memoryVectorStore();
  const rankOptions: RankOptions = {
    stages: options.stage.startsWith("hard-filters") ? {} : { "hard-filters": false },
    ...(lexical ? { bm25: { ...options.bm25, queryBuilder, master: profile.master } } : {}),
    ...(dense ? { dense: { embedder, store, chunking, bestChunks, queryBuilder, master: profile.master } } : {}),
    ...(fused ? { fusion: { constant: fusionConstant } } : {}),
  };
  const rerankRuns: RerankRun[] = [];
  /** The variants measured with the stage's own ranking; for a fused stage also the two rankings it fuses, from the same run. */
  const variants: VariantResult[] = [];
  const fusedParts: Record<"bm25" | "dense" | "fused", VariantResult[]> = { bm25: [], dense: [], fused: [] };
  for (const variant of profile.variants) {
    const labels = rated.get(variant.id);
    if (labels === undefined) continue;
    const judgments: Judgments = new Map(labels.map((label) => [label.snapshot.id, label.rating]));
    const jobs = labels.map((label) => jobOf(label.snapshot));
    const rerank = reranked ? { reranker: rerankerOf(options.reranker, labels, jobs, options.telemetry), master: profile.master } : undefined;
    const result = await rankJobs(jobs, variant, { ...rankOptions, ...(rerank === undefined ? {} : { rerank }) });
    options.abortCheck?.();
    if (result.reranking !== undefined) rerankRuns.push(result.reranking);
    const measure = (ranking: readonly string[]): VariantResult => measureVariant(variant.id, labels, judgments, ranking, ks);
    variants.push(measure(result.jobs.map((entry) => entry.job.id)));
    if (!fused) continue;
    // The result order is the fused one; the two it fuses are read from the ranks every job keeps.
    const ranked = (rankOf: (entry: (typeof result.jobs)[number]) => number | undefined): string[] =>
      result.jobs.flatMap((entry) => {
        const rank = rankOf(entry);
        return rank === undefined ? [] : [{ id: entry.job.id, rank }];
      }).sort((a, z) => a.rank - z.rank).map(({ id }) => id);
    fusedParts.bm25.push(measure(ranked((entry) => entry.lexical?.rank)));
    fusedParts.dense.push(measure(ranked((entry) => entry.dense?.rank)));
    // For a reranked stage the result order is the reranked one, and the fused ranking is read from the fused ranks.
    if (reranked) fusedParts.fused.push(measure(ranked((entry) => entry.fused?.rank)));
  }
  const meanOfVariants = (variants: readonly VariantResult[]): Metrics => {
    const mean = (pick: (metrics: Metrics) => number | undefined): number | undefined => meanOf(variants.map(({ metrics }) => pick(metrics)));
    return { recall: mean((m) => m.recall), precision: mean((m) => m.precision) ?? 0, ndcg: mean((m) => m.ndcg), mrr: mean((m) => m.mrr) ?? 0 };
  };
  return {
    stage: options.stage,
    ks,
    queryBuilder,
    bm25: { k1: options.bm25?.k1 ?? DEFAULT_BM25_K1, b: options.bm25?.b ?? DEFAULT_BM25_B },
    ...(fused ? { fusion: { constant: fusionConstant } } : {}),
    ...(reranked ? { reranking: rerankingOf(rerankRuns, options.reranker?.model ?? FAKE_RERANKER_MODEL) } : {}),
    ...(dense ? { dense: { embeddingModel: embedder.model, chunkSize: chunking.size, chunkOverlap: chunking.overlap, bestChunks } } : {}),
    models: [...(dense ? [denseModelOf(embedder, options)] : []), ...(reranked ? [rerankerModelOf(options.reranker)] : [])],
    variants,
    mean: meanOfVariants(variants),
    ...(fused
      ? {
          rankings: FUSED_RANKINGS.filter((ranking) => reranked || ranking !== "reranked").map((ranking) => {
            const own = ranking === (reranked ? "reranked" : "fused") ? variants : fusedParts[ranking as "bm25" | "dense" | "fused"];
            return { ranking, variants: own, mean: meanOfVariants(own) };
          }),
        }
      : {}),
    unratedVariants: profile.variants.filter((variant) => !rated.has(variant.id)).map((variant) => variant.id),
  };
}

/** The reranker of one variant: the real provider as given, or the fake one that scores each posting from its rating (with its calls reported to the telemetry). */
function rerankerOf(real: EvalOptions["reranker"], labels: LabelDataset["labels"], jobs: readonly RankableJob[], telemetry: AiTelemetrySink | undefined): { provider: AiProvider; model: string } {
  if (real !== undefined) return { provider: real.provider, model: real.model };
  const fake = fakeRerankerProvider(labels.map((label, index) => ({ job: jobs[index] as RankableJob, rating: label.rating })));
  return { provider: instrumentAiProvider(fake, telemetry, { task: "reranking", promptVersion: RERANKING_PROMPT_VERSION }), model: FAKE_RERANKER_MODEL };
}

function denseModelOf(embedder: Embedder, options: EvalOptions): StageModel {
  const kind = options.embedderKind ?? (embedder.model.startsWith("fake-") ? "fake" : "real");
  const provider = options.embedderProvider ?? (kind === "fake" ? "fake" : embedder.model.startsWith("browser/") ? "browser" : "unknown");
  return { stage: "dense", kind, provider, model: embedder.model, transport: kind === "fake" ? "fake" : provider === "browser" ? "local" : "api" };
}

function rerankerModelOf(real: EvalOptions["reranker"]): StageModel {
  return real === undefined ? { stage: "reranking", kind: "fake", provider: "fake", model: FAKE_RERANKER_MODEL, transport: "fake" } : { stage: "reranking", kind: "real", provider: real.providerId, model: real.model, transport: real.transport ?? "api" };
}

/** The reranking of the whole run: the prompt version and model, and the counts of all variants added. A failed or repaired batch shows in the counts. */
function rerankingOf(runs: readonly RerankRun[], model: string): NonNullable<EvalResult["reranking"]> {
  const total = (pick: (run: RerankRun) => number): number => runs.reduce((sum, run) => sum + pick(run), 0);
  return { promptVersion: RERANKING_PROMPT_VERSION, model, sent: total((run) => run.sent), batches: total((run) => run.batches), failedBatches: total((run) => run.failedBatches), repairedBatches: total((run) => run.repairedBatches) };
}

/** The metrics and the success target of one variant for a ranking of its rated postings. */
function measureVariant(variantId: string, labels: LabelDataset["labels"], judgments: Judgments, ranking: readonly string[], ks: EvalKs): VariantResult {
  const share = precisionAtK(ranking, judgments, SUCCESS_TARGET.topK);
  const missing = clearlyFittingMissing(ranking, judgments, SUCCESS_TARGET.clearlyFittingWithin).length;
  return {
    variantId,
    postings: judgments.size,
    interesting: labels.filter((label) => isInteresting(label.rating)).length,
    clearlyFitting: labels.filter((label) => isClearlyFitting(label.rating)).length,
    metrics: {
      recall: recallAtK(ranking, judgments, ks.recall),
      precision: precisionAtK(ranking, judgments, ks.precision),
      ndcg: ndcgAtK(ranking, judgments, ks.ndcg),
      mrr: reciprocalRank(ranking, judgments),
    },
    coverage: coverageOfTop(ranking, new Set(judgments.keys())),
    target: { interestingShare: share, clearlyFittingMissing: missing, met: share >= SUCCESS_TARGET.minInterestingShare && missing === 0 },
  };
}
