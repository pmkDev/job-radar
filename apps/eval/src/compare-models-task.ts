import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BROWSER_EMBEDDING_MODEL_ID, BROWSER_MODEL, BROWSER_MODEL_CANDIDATES, isBrowserModelPinned, isCommitRevision, JobRadarError, LABEL_SCHEMA_VERSION, PROFILE_SCHEMA_VERSION, summarizeAiCalls } from "@job-radar/core";
import { loadDataset } from "./dataset-files.js";
import { DEFAULT_KS, type EvalKs, type EvalStage } from "./evaluate.js";
import { fakeHashingEmbedder } from "./fake-embedder.js";
import { compareEmbeddingModels, type ComparisonCandidate } from "./model-comparison.js";
import { buildComparisonRecord, comparedModelFileName, comparisonFileName } from "./model-comparison-record.js";
import { formatComparisonReport } from "./model-comparison-report.js";
import { latestCommit, type FetchJson } from "./model-revision.js";
import { nodeEmbedder, type CreateExtractor } from "./node-embedder.js";

/**
 * The stages a comparison can measure: the dense stage and the fusion of BM25 and dense, with or without the hard filters.
 * Not the reranked stages, whose fake reranker reads the ratings and so says nothing about an embedding model.
 */
export const COMPARISON_STAGES = ["dense", "hard-filters+dense", "fused", "hard-filters+fused"] as const satisfies readonly EvalStage[];

export interface CompareModelsOptions {
  /** A dataset folder or file; the profile is `profile` or the one beside it. */
  dataset: string;
  profile?: string | undefined;
  stage: EvalStage;
  ks?: EvalKs;
  /** Two fake hashing models instead of the real ones: no weights, no network. This is what CI runs. */
  fakeModels: boolean;
  /** Commits to use, by model id, instead of the pin (the app's model) or the host's latest commit (the others). */
  revisions: Readonly<Record<string, string>>;
  writeRecord: boolean;
  recordDirectory: string;
  date: Date;
  evalApp: string;
  /** Replaces the loading of the real models (tests). */
  createExtractor?: CreateExtractor | undefined;
  /** Replaces the lookup of a commit at the model host (tests). */
  fetchJson?: FetchJson | undefined;
}

/** The revision a hand run uses for a model: the one the user gave, the app's pin for the app's model, else the host's latest commit. */
async function revisionOf(id: string, options: CompareModelsOptions): Promise<string> {
  const given = options.revisions[id];
  if (given !== undefined) return given;
  if (id === BROWSER_MODEL.id) return BROWSER_MODEL.revision;
  return latestCommit(id, options.fetchJson);
}

/** The models of the comparison: the candidates of the core, with their real embedders or, for a fake run, hashing models. */
async function candidatesOf(options: CompareModelsOptions): Promise<ComparisonCandidate[]> {
  const known = new Set<string>(BROWSER_MODEL_CANDIDATES.map((candidate) => candidate.id));
  for (const id of Object.keys(options.revisions)) {
    if (!known.has(id)) throw new JobRadarError("INVALID_OPTION", `--revision names "${id}", which is not a candidate (${[...known].join(", ")})`);
  }
  // A stale or empty pin of the app's model would only surface as a bare "not a commit hash"; say what to run instead.
  if (!options.fakeModels && options.revisions[BROWSER_MODEL.id] === undefined && !isBrowserModelPinned()) {
    throw new JobRadarError("INVALID_CONFIG", `The pin of ${BROWSER_MODEL.id} is empty or not a full commit hash; run "npm run pin:browser-model" to write it, or give --revision ${BROWSER_MODEL.id}=<commit>`);
  }
  const candidates: ComparisonCandidate[] = [];
  for (const [index, candidate] of BROWSER_MODEL_CANDIDATES.entries()) {
    if (options.fakeModels) {
      // Two different fake models, so that the comparison has two rankings to compare; the ids stand for the candidates.
      const embedder = index === 0 ? fakeHashingEmbedder() : fakeHashingEmbedder({ model: `fake-hashing-v${index + 1}`, dimensions: 128 + 64 * index, seed: index * 7919 });
      candidates.push({ id: candidate.id, label: candidate.label, revision: "fake", textPrefix: candidate.textPrefix, embedder });
      continue;
    }
    const revision = await revisionOf(candidate.id, options);
    if (!isCommitRevision(revision)) throw new JobRadarError("INVALID_OPTION", `The revision of ${candidate.id} must be a full commit hash of 40 hex digits, not "${revision}"`);
    candidates.push({ id: candidate.id, label: candidate.label, revision, textPrefix: candidate.textPrefix, embedder: nodeEmbedder(candidate, revision, options.createExtractor) });
  }
  return candidates;
}

/**
 * Compares the candidate browser models on a dataset with the fixed split and the parameter search, prints the models side
 * by side, and writes the run records. The real models download their weights on the first run, so this is for a hand run;
 * `fakeModels` runs without them.
 */
export async function runCompareModels(options: CompareModelsOptions, stdout: (text: string) => void): Promise<number> {
  const loaded = loadDataset(options.dataset, options.profile);
  const candidates = await candidatesOf(options);
  const comparison = await compareEmbeddingModels(loaded.dataset, loaded.profile, candidates, { stage: options.stage, ks: options.ks ?? DEFAULT_KS, defaultId: BROWSER_EMBEDDING_MODEL_ID });
  if (options.fakeModels) stdout("Fake models: two hashing models stand in for the candidates (no weights, no network). The numbers test the comparison, not the models.\n\n");
  stdout(formatComparisonReport(comparison, options.date, { fakeModels: options.fakeModels }));
  if (options.writeRecord) {
    const record = buildComparisonRecord({
      comparison,
      fakeModels: options.fakeModels,
      date: options.date,
      versions: { evalApp: options.evalApp, node: process.version, labelSchema: LABEL_SCHEMA_VERSION, profileSchema: PROFILE_SCHEMA_VERSION },
      profile: { profileId: loaded.profile.profileId, profileVersion: loaded.profile.profileVersion },
      dataset: { labels: loaded.dataset.labels.length, postings: new Set(loaded.dataset.labels.map((label) => label.snapshot.id)).size, sha256: loaded.sha256 },
      ai: summarizeAiCalls([]),
    });
    const directory = resolve(options.recordDirectory);
    mkdirSync(directory, { recursive: true });
    for (const model of record.models) writeFileSync(join(directory, comparedModelFileName(record, model)), `${JSON.stringify(model.run, null, 2)}\n`);
    const file = join(directory, comparisonFileName(record));
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
    stdout(`Run records: ${record.models.map((model) => join(directory, comparedModelFileName(record, model))).join(", ")}\nComparison record: ${file}\n`);
  }
  return 0;
}
