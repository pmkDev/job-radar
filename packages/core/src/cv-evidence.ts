import { checkFactIds, checkTermSupport, compareUndecided, judgeBorderline, type EvidenceProblem, type JudgeStage, type SimilarityStage, type StatementStatus } from "./evidence-support.js";
import type { JudgeReport } from "./explanation-judge.js";
import { checkSimilarityThresholds } from "./explanation-similarity.js";
import type { CvLine, StructuredCv } from "./generate-cv.js";
import type { ProfileMaster } from "./profile.js";
import type { CvSectionKind } from "./prompts/cv-generation.js";
import { explanationFacts } from "./prompts/explanation.js";
import { unnamedSkills } from "./skill-synonyms.js";

/** A CV line with what the evidence check found. */
export interface CheckedCvLine extends CvLine {
  status: StatementStatus;
  /** Empty exactly when the status is not `unsupported`. */
  problems: EvidenceProblem[];
  /** The ids of the listed skills (the groups of the skill and synonym list) the line names but its facts do not. */
  unsupportedTerms: string[];
  /** Set on a borderline line that no judge decided: it is "similar", but not fully checked. */
  note?: "not-fully-checked";
}

export interface CheckedCvSection {
  kind: CvSectionKind;
  lines: CheckedCvLine[];
}

/** A line that still needs the user's attention: where it is, and why. */
export interface CvLineAttention {
  section: CvSectionKind;
  /** The position of the line within its section, from 0. */
  line: number;
  text: string;
  problems: EvidenceProblem[];
  unsupportedTerms: string[];
}

/** A structured CV after the evidence check: the same CV with a status per line and the list of unsupported lines. */
export interface CheckedCv extends Omit<StructuredCv, "sections"> {
  sections: CheckedCvSection[];
  /** The unsupported lines, in CV order; empty when no line is marked. */
  needsAttention: CvLineAttention[];
  /** What the judge stage did; absent when no line was borderline. */
  judge?: JudgeReport;
}

export interface CheckCvOptions {
  /** The embedding stage for lines the skill list could not decide; without it no embedding call is made. */
  similarity?: SimilarityStage;
  /** The judge stage for borderline lines; without it the judge is off. */
  judge?: JudgeStage;
}

/** The part of a CV the check reads: a `StructuredCv`, or a `CheckedCv` to check again (earlier statuses are ignored). */
export type CvToCheck = Omit<StructuredCv, "sections"> & { sections: { kind: CvSectionKind; lines: CvLine[] }[] };

interface Item extends CheckedCvLine {
  factTexts: string[];
}

/**
 * Checks every line of a CV against the profile facts it references, with the evidence check of the explanation. A line
 * with no fact id, or an id that is not in the profile, is `unsupported` (`fact-not-in-profile`); so is one that names a
 * listed skill its facts do not name (`quote-not-supporting`, with the skill's id in `unsupportedTerms`). Otherwise the
 * skill and synonym list marks it `supported` ("K8s" backs "Kubernetes"), and what it cannot decide goes to the
 * embedding stage and the judge band as in `explainFit`; without them such a line stays `unchecked`. The result is a new
 * value; the CV and the profile are not changed. Only text and fact ids are read, so an edited CV, or an already checked
 * one, is checked again the same way. Fails with `INVALID_OPTION` for invalid thresholds before any request.
 */
export async function checkCvEvidence(cv: CvToCheck, master: ProfileMaster, options: CheckCvOptions = {}): Promise<CheckedCv> {
  if (options.similarity?.thresholds) checkSimilarityThresholds(options.similarity.thresholds);
  const facts = explanationFacts(master);
  const first = cv.sections.map(({ lines }) =>
    lines.map(({ text, factIds }): Item => {
      const ids = checkFactIds(factIds, facts);
      const base = { text, factIds: [...factIds], factTexts: ids.texts, unsupportedTerms: [] };
      if (ids.status === "unsupported") return { ...base, status: "unsupported", problems: ["fact-not-in-profile"] };
      const joined = ids.texts.join("\n");
      const unnamed = unnamedSkills(text, joined);
      if (unnamed.length > 0) return { ...base, status: "unsupported", problems: ["quote-not-supporting"], unsupportedTerms: unnamed };
      return { ...base, status: checkTermSupport(text, joined), problems: [] };
    }),
  );
  const flat = first.flat();
  const pairOf = (item: Item) => ({ claim: item.text, text: item.factTexts.join("\n") });
  const embedded = options.similarity ? await compareUndecided(flat, pairOf, options.similarity) : { items: flat, borderline: [] };
  const { items, report } = await judgeBorderline(embedded.items, embedded.borderline, pairOf, options.judge);

  let next = 0;
  const needsAttention: CvLineAttention[] = [];
  const sections = cv.sections.map(({ kind, lines }): CheckedCvSection => ({
    kind,
    lines: lines.map((_line, line): CheckedCvLine => {
      const { factTexts: _texts, ...checked } = items[next++] as Item;
      if (checked.status === "unsupported") needsAttention.push({ section: kind, line, text: checked.text, problems: [...checked.problems], unsupportedTerms: [...checked.unsupportedTerms] });
      return checked;
    }),
  }));
  const { sections: _sections, ...rest } = cv as CvToCheck & { needsAttention?: unknown; judge?: unknown };
  const { needsAttention: _attention, judge: _judge, ...carried } = rest;
  return { ...carried, sections, needsAttention, ...(report ? { judge: report } : {}) };
}
