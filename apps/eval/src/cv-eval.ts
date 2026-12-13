import {
  atsKeywordCoverage,
  checkAtsLayout,
  checkCvEvidence,
  CV_ANSWER_SCHEMA_VERSION,
  CV_PROMPT_VERSION,
  generateCv,
  instrumentAiProvider,
  JobRadarError,
  type AiTelemetrySink,
  type AtsRule,
  type StructuredCv,
} from "@job-radar/core";
import type { CvCase, CvEvalDataset } from "./cv-dataset.js";
import { fakeExplainerProvider } from "./explanation-eval.js";

/** The name of the fake CV model; a change to how it answers changes the name, so that records of different scriptings are not compared. */
export const FAKE_CV_MODEL = "fake-cv-v1";

/** The ATS rules in the order the core reports them. */
export const ATS_RULES: readonly AtsRule[] = ["single-column", "standard-headings", "extractable-text", "reading-order"];

export interface CvEvalOptions {
  /** Receives one record per CV request, like the app's telemetry sink. */
  telemetry?: AiTelemetrySink;
}

/** Line counts of the evidence check. */
export interface LineCounts {
  total: number;
  supported: number;
  unchecked: number;
  unsupported: number;
  /** Unsupported lines as a share of all lines; undefined without lines. The target is 0. */
  unsupportedShare: number | undefined;
}

/** How many of the CVs passed one ATS rule. */
export interface AtsRuleTally {
  rule: AtsRule;
  passed: number;
  cvs: number;
}

/** The measurements of the CVs of one variant (or of all variants). Counts and numbers only. */
export interface CvGroupResult {
  cvs: number;
  lines: LineCounts;
  atsRules: AtsRuleTally[];
  /** Mean keyword coverage in percent over the CVs whose posting has must-have terms; undefined when none has. */
  keywordCoverage: { meanPercent: number; cvs: number } | undefined;
}

/** What the CV task measured. No posting, CV line or term of the dataset appears in it. */
export interface CvEvalResult {
  model: string;
  promptVersion: string;
  answerSchemaVersion: number;
  /** Requests made: one per case. */
  requests: number;
  /** The measured CVs (control cases left out), over all variants. */
  overall: CvGroupResult;
  /** The measured CVs per variant of the profile that has one, in the profile's order. */
  variants: { variantId: string; result: CvGroupResult }[];
  /** The control cases: each holds a deliberately unsupported line, and the metric must catch it. */
  controls: { cases: number; caught: number };
}

/** The plain text a text extraction of the rendered CV would give: each heading and each line on its own line. */
function extractedTextOf(cv: StructuredCv): string {
  return cv.sections
    .filter(({ lines }) => lines.length > 0)
    .flatMap(({ kind, lines }) => [cv.headings[kind], ...lines.map(({ text }) => text)])
    .join("\n");
}

interface Measured {
  entry: CvCase;
  lines: { status: string }[];
  atsPassed: Record<AtsRule, boolean>;
  coverage: number | undefined;
}

function groupOf(measured: readonly Measured[]): CvGroupResult {
  const statuses = measured.flatMap(({ lines }) => lines.map(({ status }) => status));
  const count = (status: string): number => statuses.filter((candidate) => candidate === status).length;
  const coverages = measured.flatMap(({ coverage }) => (coverage === undefined ? [] : [coverage]));
  return {
    cvs: measured.length,
    lines: {
      total: statuses.length,
      supported: count("supported") + count("similar"),
      unchecked: count("unchecked"),
      unsupported: count("unsupported"),
      unsupportedShare: statuses.length === 0 ? undefined : count("unsupported") / statuses.length,
    },
    atsRules: ATS_RULES.map((rule) => ({ rule, passed: measured.filter(({ atsPassed }) => atsPassed[rule]).length, cvs: measured.length })),
    keywordCoverage: coverages.length === 0 ? undefined : { meanPercent: Math.round((coverages.reduce((sum, value) => sum + value, 0) / coverages.length) * 10) / 10, cvs: coverages.length },
  };
}

/**
 * Generates a CV for every case with `generateCv` and a fake provider that gives the scripted answer, checks every line
 * with `checkCvEvidence` (no embedding or judge stage), and checks the ATS layout of the CV and the plain text of its
 * sections with `checkAtsLayout` and the keyword coverage of the posting's must-have terms with `atsKeywordCoverage`.
 * Control cases are checked the same way but kept out of the measured CVs: they count only whether the check marked at
 * least one line unsupported. A scripted answer the schema rejects fails with `INVALID_MODEL_OUTPUT`.
 */
export async function evaluateCvs({ cases, profile }: CvEvalDataset, options: CvEvalOptions = {}): Promise<CvEvalResult> {
  const measured: Measured[] = [];
  let controlCases = 0;
  let controlsCaught = 0;
  for (const entry of cases) {
    const variant = profile.variants.find((candidate) => candidate.id === entry.variantId);
    if (variant === undefined) throw new JobRadarError("INVALID_CONFIG", `The profile has no variant "${entry.variantId}"`);
    const provider = instrumentAiProvider(fakeExplainerProvider([entry.answer], "fake-cv"), options.telemetry, { task: "cv-generation", promptVersion: CV_PROMPT_VERSION });
    const cv = await generateCv(provider, { model: FAKE_CV_MODEL, variant, master: profile.master, posting: entry.posting });
    const checked = await checkCvEvidence(cv, profile.master);
    if (entry.control) {
      controlCases += 1;
      if (checked.needsAttention.length > 0) controlsCaught += 1;
      continue;
    }
    const layout = checkAtsLayout(cv, extractedTextOf(cv));
    const coverage = atsKeywordCoverage(cv, entry.mustHaveTerms);
    measured.push({
      entry,
      lines: checked.sections.flatMap(({ lines }) => lines),
      atsPassed: Object.fromEntries(layout.rules.map(({ rule, passed }) => [rule, passed])) as Record<AtsRule, boolean>,
      coverage: coverage.available ? coverage.percent : undefined,
    });
  }
  return {
    model: FAKE_CV_MODEL,
    promptVersion: CV_PROMPT_VERSION,
    answerSchemaVersion: CV_ANSWER_SCHEMA_VERSION,
    requests: cases.length,
    overall: groupOf(measured),
    variants: profile.variants
      .filter((variant) => measured.some(({ entry }) => entry.variantId === variant.id))
      .map((variant) => ({ variantId: variant.id, result: groupOf(measured.filter(({ entry }) => entry.variantId === variant.id)) })),
    controls: { cases: controlCases, caught: controlsCaught },
  };
}
