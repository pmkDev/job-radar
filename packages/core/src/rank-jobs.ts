import { throwIfCancelled } from "./cancellation.js";
import { bm25ParametersOf, bm25Scores, type Bm25Parameters } from "./bm25.js";
import { checkChunking, chunkText, DEFAULT_CHUNKING, type ChunkingOptions } from "./chunking.js";
import { checkBestChunks, chunkVectorKey, DEFAULT_BEST_CHUNKS, queryVectorKey, scoreFromChunks, textHash, vectorsOf, type EmbeddingCacheTelemetry, type Embedder } from "./dense.js";
import { JobRadarError } from "./errors.js";
import { checkFusionConstant, DEFAULT_FUSION_CONSTANT, fuseRanks } from "./fusion.js";
import { checkRerankOptions, compareReranked, DEFAULT_RERANK_TOP, rerankJobs, type MatchScore, type RerankOptions, type RerankRun } from "./rerank.js";
import { judgeHardConditions, regionsOfVariant, type HardCondition, type RankableJob } from "./hard-filters.js";
import type { ProfileMaster, ProfileVariant } from "./profile.js";
import { buildQuery, DEFAULT_QUERY_BUILDER, type QueryBuilderName } from "./query-builders.js";
import { REGIONS, type RegionDefinition } from "./regions.js";
import { tokenize, tokenizeQuery } from "./tokenize.js";
import { memoryVectorStore, type VectorStore } from "./vector-store.js";

export { HARD_CONDITIONS, type HardCondition, type RankableJob } from "./hard-filters.js";

/** How many full texts one `rankJobs` run loads at most, unless `fullText.maxLoads` says otherwise. */
export const DEFAULT_MAX_TEXT_LOADS = 50;

/** How many full texts load at the same time; fixed, small enough not to flood one board. */
const TEXT_LOAD_CONCURRENCY = 4;

/**
 * The matching pipeline: pure staged functions over postings and one role variant. Each stage takes the candidates
 * the previous one kept and returns the ones it keeps, and the result records what each stage did. Today there are six
 * stages, the hard filters, the full-text load, the lexical (BM25) ranking, the dense (embedding) ranking, the fusion of both and the reranking; later stages
 * are added to `STAGES` in order and switched through `RankOptions.stages`, without changing the shape of the result.
 */

/** The stages, in the order they run. */
export const RANK_STAGES = ["hard-filters", "full-text", "bm25", "dense", "fused", "reranked"] as const;

export type RankStage = (typeof RANK_STAGES)[number];

/** Switches for the stages. A stage that is left out runs; `false` skips it and it passes every candidate on unchanged. */
export type RankStageSwitches = Partial<Record<RankStage, boolean>>;

/**
 * Loads the full text of one posting, for example through the source's description request. A rejection means the text
 * could not be loaded; a `JobRadarError` with the code `POSTING_NOT_FOUND` means the posting is gone because a newer
 * radar load replaced the entries, which `rankJobs` treats as a skipped load.
 */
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

export interface Bm25Options extends Bm25Parameters {
  /** The named way the query text is built from the variant and the master profile; `DEFAULT_QUERY_BUILDER` by default. */
  queryBuilder?: QueryBuilderName;
  /** The master profile the variant's fact ids refer to; the builders that use facts need it. */
  master?: ProfileMaster;
}

export interface DenseOptions {
  /** Embeds the chunks and the query. Its `model` is part of every cache key. */
  embedder: Embedder;
  /** Where the vectors are kept between runs; a store of its own for this call (nothing is cached across calls) when left out. */
  store?: VectorStore;
  /** How the posting texts are cut into chunks; `DEFAULT_CHUNKING` by default. */
  chunking?: ChunkingOptions;
  /** How many of a posting's best chunks make its score (their mean); `DEFAULT_BEST_CHUNKS` by default. */
  bestChunks?: number;
  /** The named way the query text is built from the variant and the master profile; `DEFAULT_QUERY_BUILDER` by default. */
  queryBuilder?: QueryBuilderName;
  /** The master profile the variant's fact ids refer to; the builders that use facts need it. */
  master?: ProfileMaster;
  /**
   * Asked once, with the texts (the query and the chunks) the vector store holds no vector for, before the first of them
   * is embedded; not asked when the store holds all of them. When it answers false, nothing is embedded and the dense
   * stage ranks nothing (`declined` in its report), so the later stages work with the other rankings. The caller uses it
   * to check the embedding task's cost limit (`planEmbedding`).
   */
  approve?: (texts: readonly string[]) => Promise<boolean>;
  /** Reports the vectors the store already held as cache hits (see `vectorsOf`); without it nothing is recorded. */
  telemetry?: EmbeddingCacheTelemetry;
}

export interface FusionOptions {
  /** The constant of Reciprocal Rank Fusion, a number of 0 or more; `DEFAULT_FUSION_CONSTANT` (60) by default. */
  constant?: number;
}

export interface RankOptions {
  stages?: RankStageSwitches;
  /** Without it the lexical stage has no query to build and does not run. `{}` runs it with the defaults (which need `master`). */
  bm25?: Bm25Options;
  /** Without it the dense stage has no embedder and does not run. */
  dense?: DenseOptions;
  /**
   * Without it the fusion stage does not run. `{}` runs it with the defaults. It fuses the rankings that the lexical and
   * the dense stage made; if only one of them ran it fuses that one, so the order stays as the stage made it.
   */
  fusion?: FusionOptions;
  /**
   * Without it the reranking stage does not run and no job gets a `match`. `{}` runs it without a reranker: every job
   * gets a score and a label from its rank by the fallback rule (see `fallbackMatch`) and the result says that no
   * reranker was used. With `reranker` the top of the fused ranking is scored by the model; see `RerankOptions`.
   */
  rerank?: RerankOptions;
  /** Without it the full-text stage has nothing to load with and does not run. */
  fullText?: FullTextOptions;
  /** The region definitions the variant's region ids refer to; the core's `REGIONS` by default. */
  regions?: readonly RegionDefinition[];
  /**
   * Called as each stage starts and ends, in the order the stages run, so that a caller can show where the run is. A
   * stage that does not run reports `skipped` without having started.
   */
  onStage?: (event: RankStageEvent) => void;
  /**
   * Aborting it stops the run with a `JobRadarError` of the code `CANCELLED`: before each stage, before each full-text
   * load, each batch of embeddings and each reranking request. Nothing is returned for a cancelled run.
   */
  signal?: AbortSignal;
}

/** A stage starting, ending or not running; `received` and `kept` are the numbers of candidates it took and passed on (`kept` only when it ended or was skipped). */
export type RankStageEvent = { stage: RankStage; status: "started"; received: number } | { stage: RankStage; status: "finished" | "skipped"; received: number; kept: number };

/**
 * Why a posting that needed a full text has none: the run's limit was used up, the loader failed, or a newer radar load
 * replaced the entries and the posting was not found any more (a skipped load, no failure).
 */
export type TextMissingReason = "over-limit" | "load-failed" | "replaced";

/** Where the lexical stage put a job: rank 1 is the best match for the variant's query. */
export interface LexicalScore {
  rank: number;
  /** The BM25 score; 0 for a job that shares no term with the query. */
  score: number;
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
  /** Set when the posting needed a full text and has none. The job is kept with its listing data. */
  textMissing?: TextMissingReason;
  /** Set when the lexical stage ran. Jobs with equal scores are ranked in the order they came in. */
  lexical?: LexicalScore;
  /** Set when the dense stage ran. */
  dense?: DenseScore;
  /** Set when the fusion stage ran: the fused rank and score, next to the ranks of the stages that were fused. */
  fused?: FusedScore;
  /** Set when the reranking stage ran: the 0 to 100 score and the label, from the reranker or from the fallback rule. */
  match?: MatchScore;
}

/**
 * Where the fusion stage put a job: rank 1 is the best fused job. The job keeps its `lexical` and `dense` ranks, so a
 * job that only one stage ranked shows which one (`lexicalRank` or `denseRank` is then missing).
 */
export interface FusedScore {
  rank: number;
  /** The sum of 1 / (constant + rank) over the rankings that hold the job. */
  score: number;
  /** The BM25 rank the fusion read; missing when the lexical stage did not rank the job. */
  lexicalRank?: number;
  /** The dense rank the fusion read; missing when the dense stage did not rank the job. */
  denseRank?: number;
}

/** Where the dense stage put a job: rank 1 is the job whose best chunks are closest to the variant's query. */
export interface DenseScore {
  rank: number;
  /** The mean cosine similarity of the job's best chunks to the query, from -1 to 1; 0 for a job without text. */
  score: number;
  /** How many chunks the job's text has; 0 for a job with neither title nor text, which is ranked last. */
  chunks: number;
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
  /** Set by the dense stage: how many chunks and queries it sent to the embedder; the ones found in the vector store are not counted. */
  embedded?: number;
  /** Set when the dense stage was declined by `dense.approve`: nothing was embedded and the stage did not rank. */
  declined?: true;
}

export interface RankResult {
  variantId: string;
  /** The jobs that every stage kept, in the order given. */
  jobs: RankedJob[];
  /** One report per stage, in the order the stages run. */
  stages: RankStageReport[];
  /** Set when the reranking stage ran: whether a reranker was used, with which prompt version and model, and how its batches went. */
  reranking?: RerankRun;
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
  bm25: Bm25Options | undefined;
  dense: DenseOptions | undefined;
  fusion: FusionOptions | undefined;
  rerank: RerankOptions | undefined;
  signal: AbortSignal | undefined;
}

interface StageOutcome {
  kept: Candidate[];
  dropped: DroppedJob[];
  textLoaded?: number;
  embedded?: number;
  declined?: true;
  reranking?: RerankRun;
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

type LoadResult = { kind: "text"; text: string } | { kind: "failed" } | { kind: "replaced" };

async function loadOne(load: TextLoader, job: RankableJob): Promise<LoadResult> {
  try {
    const text = await Promise.resolve().then(() => load(job));
    return typeof text === "string" && text.trim() !== "" ? { kind: "text", text } : { kind: "failed" };
  } catch (error) {
    return error instanceof JobRadarError && error.code === "POSTING_NOT_FOUND" ? { kind: "replaced" } : { kind: "failed" };
  }
}

/** Runs the loads with at most `TEXT_LOAD_CONCURRENCY` in flight; `record` gets each result, and the caller reads them by candidate, not by arrival. */
async function loadConcurrently(candidates: readonly Candidate[], load: TextLoader, record: (candidate: Candidate, result: LoadResult) => void, signal: AbortSignal | undefined): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < candidates.length) {
      throwIfCancelled(signal);
      const candidate = candidates[next++] as Candidate;
      record(candidate, await loadOne(load, candidate.job));
    }
  };
  await Promise.all(Array.from({ length: Math.min(TEXT_LOAD_CONCURRENCY, candidates.length) }, worker));
}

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
  async run(candidates, { variant, regionDefinitions, hardFilters: judge, fullText: options, signal }) {
    if (options === undefined) return { kept: [...candidates], dropped: [] };
    const limit = maxLoadsOf(options);
    const regions = judge ? regionsOfVariant(variant, regionDefinitions) : [];
    const kept: Candidate[] = [];
    const dropped: DroppedJob[] = [];
    // The postings that get a load are the first `limit` without a text, in the order given.
    const toLoad = candidates.filter(({ job }) => job.descriptionText === undefined).slice(0, limit);
    const results = new Map<Candidate, LoadResult>();
    await loadConcurrently(toLoad, options.load, (candidate, result) => results.set(candidate, result), signal);
    let textLoaded = 0;
    // The results are read in the order of the candidates, never in the order the loads finish.
    for (const candidate of candidates) {
      if (candidate.job.descriptionText !== undefined) {
        kept.push(candidate);
        continue;
      }
      const result = results.get(candidate);
      if (result === undefined) {
        kept.push({ ...candidate, textMissing: "over-limit" });
        continue;
      }
      if (result.kind !== "text") {
        kept.push({ ...candidate, textMissing: result.kind === "replaced" ? "replaced" : "load-failed" });
        continue;
      }
      textLoaded += 1;
      const job = { ...candidate.job, descriptionText: result.text };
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

/** The text of a job the lexical stage reads: the title and the full text; a job without a text is judged on its title alone. */
const lexicalText = (job: RankableJob): string => `${job.title}\n${job.descriptionText ?? ""}`;

/**
 * Ranks the candidates by BM25 against the query built for the variant. The corpus for the term statistics is the
 * candidates it receives, so a job's score depends on the others. Nothing is dropped; the kept jobs come back in rank order.
 */
const bm25: StageDefinition = {
  id: "bm25",
  available: ({ bm25: options }) => options !== undefined,
  async run(candidates, { variant, bm25: options }) {
    if (options === undefined) return { kept: [...candidates], dropped: [] };
    const parameters = bm25ParametersOf(options);
    const query = tokenizeQuery(buildQuery(options.queryBuilder ?? DEFAULT_QUERY_BUILDER, { variant, ...(options.master === undefined ? {} : { master: options.master }) }));
    const scores = bm25Scores(candidates.map(({ job }) => tokenize(lexicalText(job))), query, parameters);
    const order = candidates.map((_, index) => index).sort((a, z) => (scores[z] ?? 0) - (scores[a] ?? 0) || a - z);
    const kept = order.map((index, position): Candidate => ({ ...(candidates[index] as Candidate), lexical: { rank: position + 1, score: scores[index] ?? 0 } }));
    return { kept, dropped: [] };
  },
};

/**
 * Ranks the candidates by the similarity of their best chunks to the query embedding. The title and the full text are
 * cut into chunks, every chunk and the query are embedded (what the vector store holds is not embedded again), and a
 * job's score is the mean cosine similarity of its best chunks. Nothing is dropped; the kept jobs come back in rank
 * order, ties in the order they came in. This stage orders by the dense score alone, so when the lexical stage ran
 * before, its `lexical` data stays on the job but its order is replaced; the fusion stage combines both.
 */
const dense: StageDefinition = {
  id: "dense",
  available: ({ dense: options }) => options !== undefined,
  async run(candidates, { variant, dense: options, signal }) {
    if (options === undefined) return { kept: [...candidates], dropped: [] };
    const { embedder } = options;
    const store = options.store ?? memoryVectorStore();
    const chunking = checkChunking(options.chunking ?? DEFAULT_CHUNKING);
    const best = checkBestChunks(options.bestChunks ?? DEFAULT_BEST_CHUNKS);
    const queryText = buildQuery(options.queryBuilder ?? DEFAULT_QUERY_BUILDER, { variant, ...(options.master === undefined ? {} : { master: options.master }) });
    const queryKey = queryVectorKey(queryText, embedder.model);

    const chunked = candidates.map(({ job }) => {
      const text = lexicalText(job);
      const hash = textHash(text);
      return chunkText(text, chunking).map((chunk, index) => ({ key: chunkVectorKey({ postingId: job.id, textHash: hash, model: embedder.model, chunking, index }), text: chunk }));
    });
    const { vectors, embedded, declined } = await vectorsOf(store, embedder, [{ key: queryKey, text: queryText }, ...chunked.flat()], signal, options.approve, options.telemetry);
    // Declined: no vector was made, so the stage ranks nothing and the order it received stays.
    if (declined) return { kept: [...candidates], dropped: [], embedded: 0, declined: true };
    const query = vectors.get(queryKey) as readonly number[];
    // Searches only the chunks of these candidates: the store may hold the vectors of other postings and runs.
    const hits = await store.search(query, { among: chunked.flat().map(({ key }) => key) });
    const scoreOfKey = new Map(hits.map(({ key, score }) => [key, score]));
    const scored = candidates.map((candidate, index) => {
      const keys = (chunked[index] ?? []).map(({ key }) => key);
      return { candidate, chunks: keys.length, score: scoreFromChunks(keys.map((key) => scoreOfKey.get(key) ?? 0), best) };
    });
    const order = scored.map((_, index) => index).sort((a, z) => {
      const first = scored[a] as (typeof scored)[number];
      const second = scored[z] as (typeof scored)[number];
      // A job without any chunk has no similarity to speak of; it goes after every job that has one.
      return Number(second.chunks > 0) - Number(first.chunks > 0) || second.score - first.score || a - z;
    });
    const kept = order.map((index, position): Candidate => {
      const { candidate, chunks, score } = scored[index] as (typeof scored)[number];
      return { ...candidate, dense: { rank: position + 1, score, chunks } };
    });
    return { kept, dropped: [], embedded };
  },
};

/**
 * Fuses the lexical and the dense ranking with Reciprocal Rank Fusion: a job scores the sum of 1 / (constant + rank)
 * over the rankings that hold it, so no score of either stage is compared with the other. Each job keeps its own ranks
 * and gets its fused rank and score; a job that one ranking lacks scores with the other one alone. Nothing is dropped;
 * the kept jobs come back in fused order. When no candidate carries a rank (both stages switched off) the candidates pass on unchanged; without options for either stage the fusion stage does not run.
 */
const fused: StageDefinition = {
  id: "fused",
  available: ({ fusion: options, bm25: lexicalOptions, dense: denseOptions }) => options !== undefined && (lexicalOptions !== undefined || denseOptions !== undefined),
  async run(candidates, { fusion: options }) {
    if (options === undefined || candidates.every(({ lexical, dense: denseScore }) => lexical === undefined && denseScore === undefined)) return { kept: [...candidates], dropped: [] };
    const positions = fuseRanks(candidates.map(({ lexical, dense: denseScore }) => [lexical?.rank, denseScore?.rank]), checkFusionConstant(options.constant ?? DEFAULT_FUSION_CONSTANT));
    const order = candidates.map((_, index) => index).sort((a, z) => (positions[a]?.rank ?? 0) - (positions[z]?.rank ?? 0));
    const kept = order.map((index): Candidate => {
      const candidate = candidates[index] as Candidate;
      const { rank, score } = positions[index] as (typeof positions)[number];
      return { ...candidate, fused: { rank, score, ...(candidate.lexical === undefined ? {} : { lexicalRank: candidate.lexical.rank }), ...(candidate.dense === undefined ? {} : { denseRank: candidate.dense.rank }) } };
    });
    return { kept, dropped: [] };
  },
};

/**
 * Gives every candidate a 0 to 100 score and a label (strong, partial, weak). The first `top` candidates (the best of
 * the fused ranking) go to the reranker in batches; every other candidate, and every candidate of a failed batch, is
 * scored from its rank by the fallback rule. The reranked candidates are then ordered by their score (equal scores keep
 * their order); the candidates of a failed batch follow all candidates the reranker scored, in their fused order, with
 * fallback scores capped at the lowest reranker score (see `rerankJobs`); the candidates below the top follow in the
 * order they came in. Nothing is dropped.
 */
const reranked: StageDefinition = {
  id: "reranked",
  available: ({ rerank: options }) => options !== undefined,
  async run(candidates, { variant, rerank: options, signal }) {
    if (options === undefined) return { kept: [...candidates], dropped: [] };
    const { matches, run } = await rerankJobs(
      candidates.map(({ job }) => job),
      candidates.map(({ fused: score }, index) => score?.rank ?? index + 1),
      variant,
      signal === undefined || options.signal !== undefined ? options : { ...options, signal },
    );
    const scored = candidates.map((candidate, index): Candidate => ({ ...candidate, match: matches[index] as MatchScore }));
    const window = Math.min(scored.length, options.top ?? DEFAULT_RERANK_TOP);
    const top = scored.slice(0, window).map((candidate, index) => ({ candidate, index }));
    top.sort((a, z) => compareReranked(a.candidate.match as MatchScore, z.candidate.match as MatchScore) || a.index - z.index);
    return { kept: [...top.map(({ candidate }) => candidate), ...scored.slice(window)], dropped: [], reranking: run };
  },
};

const STAGES: readonly StageDefinition[] = [hardFilters, fullText, bm25, dense, fused, reranked];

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
 * a posting that now clearly fails drops out. The minimum salary and the seniority are read from the listing; when
 * the listing gives no compensation or the title no level, they are derived from the loaded text. Up to four texts load
 * at the same time; the result does not depend on which finishes first. A posting beyond the limit, whose text fails to
 * load, or that a newer radar load replaced (`POSTING_NOT_FOUND`, reason `"replaced"`) is kept with its listing data
 * and carries `textMissing` (also listed in the stage report); a failed load never fails the run.
 *
 * With `options.bm25`, the jobs that remain are then ranked by BM25 against a query built from the variant and
 * `options.bm25.master` (see `QUERY_BUILDERS`); each job carries its `lexical` rank and score and the jobs come back in
 * rank order. Without it the order of `jobs` is kept.
 *
 * With `options.dense`, the jobs that remain are ranked by the similarity of their best chunks to the embedded query
 * (see the dense stage above): each job carries its `dense` rank and score and the jobs come back in that rank order,
 * after the lexical order if both run. Vectors are cached in `options.dense.store` by posting, text, model and chunking.
 *
 * With `options.fusion`, the lexical and the dense ranking are then fused with Reciprocal Rank Fusion (see the fusion
 * stage above): each job carries its `fused` rank and score next to its `lexical` and `dense` ranks, and the jobs come
 * back in fused order. A job that only one of the stages ranked is fused with that rank alone.
 *
 * With `options.rerank`, every job then gets a `match`: a 0 to 100 score and a label (strong, partial, weak). The top
 * of the ranking (100 jobs by default) goes to the reranker in batches of about ten, with the profile as the cacheable
 * prefix of each request, and the jobs of that top come back ordered by their score. Without a reranker (`rerank: {}`),
 * for the jobs below the top and for the jobs of a batch that failed, score and label follow the fallback rule from the
 * rank (see `fallbackMatch`); a failed batch flags its jobs (`match.rerankFailed`), orders them after the jobs the reranker
 * scored with scores capped at the lowest reranker score, and never fails the run, and
 * `result.reranking` says whether a reranker was used, the prompt version and how the batches went.
 *
 * Apart from the loader and the embedder (and the vector store) it is given, the function reads nothing but its arguments. A region id of the variant
 * that no definition has throws a `JobRadarError` with the code `INVALID_CONFIG` when the hard filters run.
 */
export async function rankJobs(jobs: readonly RankableJob[], variant: ProfileVariant, options: RankOptions = {}): Promise<RankResult> {
  // Checked before any stage runs, so that a bad limit fails the call whatever the stages do.
  if (options.fullText !== undefined) maxLoadsOf(options.fullText);
  if (options.bm25 !== undefined) bm25ParametersOf(options.bm25);
  if (options.fusion !== undefined) checkFusionConstant(options.fusion.constant ?? DEFAULT_FUSION_CONSTANT);
  if (options.rerank !== undefined) checkRerankOptions(options.rerank);
  if (options.dense !== undefined) {
    checkChunking(options.dense.chunking ?? DEFAULT_CHUNKING);
    checkBestChunks(options.dense.bestChunks ?? DEFAULT_BEST_CHUNKS);
  }
  const context: StageContext = {
    variant,
    regionDefinitions: options.regions ?? REGIONS,
    hardFilters: options.stages?.["hard-filters"] !== false,
    fullText: options.fullText,
    bm25: options.bm25,
    dense: options.dense,
    fusion: options.fusion,
    rerank: options.rerank,
    signal: options.signal,
  };
  let candidates: Candidate[] = jobs.map((job) => ({ job, unknownConditions: [] }));
  const stages: RankStageReport[] = [];
  let reranking: RerankRun | undefined;
  for (const stage of STAGES) {
    throwIfCancelled(options.signal);
    const received = candidates.length;
    if (options.stages?.[stage.id] === false || stage.available?.(context) === false) {
      stages.push({ stage: stage.id, ran: false, received, kept: received, dropped: [], textMissing: [], textLoaded: 0 });
      options.onStage?.({ stage: stage.id, status: "skipped", received, kept: received });
      continue;
    }
    options.onStage?.({ stage: stage.id, status: "started", received });
    const outcome = await stage.run(candidates, context);
    candidates = outcome.kept;
    if (outcome.reranking !== undefined) reranking = outcome.reranking;
    const textMissing = candidates.flatMap(({ job, textMissing: reason }) => (reason === undefined ? [] : [{ job, reason }]));
    options.onStage?.({ stage: stage.id, status: "finished", received, kept: candidates.length });
    stages.push({ stage: stage.id, ran: true, received, kept: candidates.length, dropped: outcome.dropped, textMissing, textLoaded: outcome.textLoaded ?? 0, ...(outcome.embedded === undefined ? {} : { embedded: outcome.embedded }), ...(outcome.declined ? { declined: true as const } : {}) });
  }
  return { variantId: variant.id, jobs: candidates, stages, ...(reranking === undefined ? {} : { reranking }) };
}
