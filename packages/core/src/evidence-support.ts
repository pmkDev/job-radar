import type { AiProvider } from "./ai-provider.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import type { Embedder } from "./dense.js";
import { JobRadarError } from "./errors.js";
import type { BulkOperationPlan } from "./ai-cost-guard.js";
import { judgeSupport, planJudge, type JudgeCalibration, type JudgeReport } from "./explanation-judge.js";
import { checkSimilarityThresholds, compareByEmbedding, DEFAULT_SIMILARITY_THRESHOLDS, type SimilarityThresholds } from "./explanation-similarity.js";
import { quoteSupportsClaim } from "./skill-synonyms.js";

/** Why a statement is not backed by the posting or the profile. */
export type EvidenceProblem = "quote-not-in-posting" | "fact-not-in-profile" | "quote-not-similar" | "quote-not-supporting";

/**
 * What is known about a statement. `unsupported`: its quote is not in the posting, its fact id is not in the profile, or
 * (with an embedder) the quote and the claim are less similar than the lower threshold. `supported`: the quote and the
 * fact exist, and the skill and synonym list confirms that the quote names the claim (its wording or a listed synonym
 * occurs in it). `similar`: the list could not decide, and the embedding similarity of claim and quote is at or above
 * the upper threshold. `unchecked`: nothing contradicts it, but no stage decided it (the list could not, and there is no
 * embedder, or it failed), so it is neither called supported nor unsupported. A borderline statement (the similarity lies
 * between the thresholds) goes to the judge when that is on and calibrated: its answer makes it `supported`, or
 * `unsupported` with the problem `quote-not-supporting`. Otherwise (judge off, not calibrated, over its limit or failed) it
 * is `similar` with the note `not-fully-checked`; a judge never makes a statement `supported` except by its answer.
 */
export type StatementStatus = "supported" | "similar" | "unsupported" | "unchecked";

/** The embedding stage: the embedder and the thresholds (`DEFAULT_SIMILARITY_THRESHOLDS` when left out). */
export interface SimilarityStage {
  embedder: Embedder;
  thresholds?: SimilarityThresholds;
}

/** The judge stage: the provider and the setting of the judge task, and its calibration state. */
export interface JudgeStage {
  provider: AiProvider;
  setting: AiTaskSetting;
  calibration: JudgeCalibration;
}

/** What a stage knows about one claim: a status, and the problems and note that go with it. */
export interface SupportVerdict {
  status: StatementStatus;
  /** Empty exactly when the status is not `unsupported`. */
  problems: EvidenceProblem[];
  /** Set on a borderline claim that no judge decided: it is "similar", but not fully checked. */
  note?: "not-fully-checked";
}

/** A claim with the text that should name it, as the embedding and judge stages compare them. */
export interface SupportPair {
  claim: string;
  text: string;
}

/**
 * Step 1: do the fact ids exist? `supported` when there is at least one id and every id is in `facts`, otherwise
 * `unsupported`. `missing` lists the ids that are not there, `texts` the texts of those that are. No id at all is
 * unsupported: a claim that names no fact is not backed by one.
 */
export function checkFactIds(factIds: readonly string[], facts: ReadonlyMap<string, string>): { status: "supported" | "unsupported"; missing: string[]; texts: string[] } {
  const missing = factIds.filter((id) => !facts.has(id));
  const texts = factIds.flatMap((id) => facts.get(id) ?? []);
  return { status: factIds.length > 0 && missing.length === 0 ? "supported" : "unsupported", missing, texts };
}

/**
 * Step 2: does the text name the claim? The skill and synonym list decides (`quoteSupportsClaim`): `supported` when it
 * does, `unchecked` when it cannot tell. This step never says `unsupported` by itself; the later stages decide the rest.
 */
export function checkTermSupport(claim: string, text: string): "supported" | "unchecked" {
  return quoteSupportsClaim(claim, text) ? "supported" : "unchecked";
}

/**
 * The embedding stage: items still `unchecked` get the verdict of the cosine similarity of claim and text (`similar`,
 * `unsupported` with the problem `quote-not-similar`, or borderline). One embedder call serves all of them; none is made
 * when the earlier stages decided every item. A borderline item is returned as `similar` with the note, and listed in
 * `borderline` (by index), for the judge stage to decide. An embedder that fails leaves the items as they were.
 */
export async function compareUndecided<T extends SupportVerdict>(items: readonly T[], pairOf: (item: T) => SupportPair, { embedder, thresholds = DEFAULT_SIMILARITY_THRESHOLDS }: SimilarityStage): Promise<{ items: T[]; borderline: number[] }> {
  const undecided = items.filter((item) => item.status === "unchecked");
  let verdicts;
  try {
    verdicts = await compareByEmbedding(embedder, undecided.map((item) => { const { claim, text } = pairOf(item); return { claim, quote: text }; }), thresholds);
  } catch {
    return { items: [...items], borderline: [] };
  }
  const byItem = new Map(undecided.map((item, index) => [item, verdicts[index]]));
  const borderline: number[] = [];
  const compared = items.map((item, index): T => {
    const verdict = byItem.get(item);
    if (verdict === "similar") return { ...item, status: "similar" };
    if (verdict === "unsupported") return { ...item, status: "unsupported", problems: ["quote-not-similar"] };
    if (verdict === "borderline") {
      borderline.push(index);
      return { ...item, status: "similar", note: "not-fully-checked" };
    }
    return item;
  });
  return { items: compared, borderline };
}

/**
 * The judge stage: the borderline items (by index) go to the judge in one call when it is on, calibrated and within its
 * limit. Its answer makes an item `supported` (no note) or `unsupported` with the problem `quote-not-supporting`; any
 * other outcome leaves the items as they are, "similar" with the note.
 */
export async function judgeBorderline<T extends SupportVerdict>(items: T[], borderline: readonly number[], pairOf: (item: T) => SupportPair, judge: JudgeStage | undefined): Promise<{ items: T[]; report: JudgeReport | undefined }> {
  if (borderline.length === 0) return { items, report: undefined };
  const skipped = (reason: "off" | "not-calibrated" | "over-limit") => ({ items, report: { outcome: "skipped", reason } as const });
  if (!judge || !judge.setting.enabled) return skipped("off");
  if (judge.calibration !== "calibrated") return skipped("not-calibrated");
  const pairs = borderline.map((index) => { const { claim, text } = pairOf(items[index] as T); return { claim, quote: text }; });
  if (planJudge(judge.setting, pairs).status !== "within-limit") return skipped("over-limit");
  const model = judge.setting.model;
  let answers: boolean[];
  try {
    answers = await judgeSupport(judge.provider, model, pairs);
  } catch (error) {
    return { items, report: { outcome: "failed", model, code: error instanceof JobRadarError ? error.code : "UNEXPECTED_RESPONSE" } };
  }
  const judged = [...items];
  borderline.forEach((index, position) => {
    const { note: _note, ...item } = judged[index] as T;
    judged[index] = (answers[position] === true ? { ...item, status: "supported" } : { ...item, status: "unsupported", problems: ["quote-not-supporting"] }) as T;
  });
  return { items: judged, report: { outcome: "judged", model } };
}

/** Characters assumed for one claim and for the facts text it is compared with, when the judge's cost is estimated before the claims exist. */
const ASSUMED_CLAIM_CHARS = 300;
const ASSUMED_FACT_CHARS = 600;

/**
 * Plans the one call the judge makes when every one of `claims` claims turns out borderline, an upper bound for the cost
 * estimate shown before a CV or an answer is generated, with the judge task's own setting and limit. Undefined when no call
 * can be made: the judge is off or not calibrated (the stage then makes no call), or there are no claims. A plan that is
 * above the limit means the stage skips its call (`over-limit`); it never asks the user.
 */
export function planJudgeBand(judge: JudgeStage | undefined, claims: number): BulkOperationPlan | undefined {
  if (!judge || !judge.setting.enabled || judge.calibration !== "calibrated" || claims < 1) return undefined;
  const pair = { claim: "c".repeat(ASSUMED_CLAIM_CHARS), quote: "f".repeat(ASSUMED_FACT_CHARS) };
  return planJudge(judge.setting, Array.from({ length: Math.floor(claims) }, () => pair));
}

export interface ClaimSupportOptions {
  /** The embedding stage for a claim the synonym list could not decide; without it no embedding call is made. */
  similarity?: SimilarityStage;
  /** The judge stage for a borderline claim; without it the judge is off. */
  judge?: JudgeStage;
}

/** The verdict on one claim: its status, the problems and note, the texts of the facts it relies on, and what the judge did. */
export interface ClaimSupport extends SupportVerdict {
  factTexts: string[];
  /** The ids that are not in the profile. */
  missingFactIds: string[];
  judge?: JudgeReport;
}

/**
 * Checks one claim text against the profile facts it references, without a posting quote: the fact ids must exist
 * (`checkFactIds`, else `unsupported` with `fact-not-in-profile`), then the terms of the claim must be named by the
 * facts' text (`checkTermSupport`: the skill and synonym list, so "K8s" backs "Kubernetes"), and what the list cannot
 * decide goes through the embedding stage and the judge band exactly as in `explainFit`. Fails with `INVALID_OPTION`
 * for invalid thresholds before any request.
 */
export async function checkClaimSupport(claim: string, factIds: readonly string[], facts: ReadonlyMap<string, string>, options: ClaimSupportOptions = {}): Promise<ClaimSupport> {
  if (options.similarity?.thresholds) checkSimilarityThresholds(options.similarity.thresholds);
  const ids = checkFactIds(factIds, facts);
  const base = { factTexts: ids.texts, missingFactIds: ids.missing };
  if (ids.status === "unsupported") return { ...base, status: "unsupported", problems: ["fact-not-in-profile"] };
  const text = ids.texts.join("\n");
  const pairOf = (): SupportPair => ({ claim, text });
  const first: SupportVerdict = { status: checkTermSupport(claim, text), problems: [] };
  const embedded = options.similarity ? await compareUndecided([first], pairOf, options.similarity) : { items: [first], borderline: [] };
  const { items, report } = await judgeBorderline(embedded.items, embedded.borderline, pairOf, options.judge);
  return { ...base, ...(items[0] as SupportVerdict), ...(report ? { judge: report } : {}) };
}
