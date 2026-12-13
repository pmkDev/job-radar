import { checkClaimSupport, checkFactIds, checkTermSupport, explanationFacts, unnamedSkills, type AnswerSentence, type ProfileMaster } from "@job-radar/core";
import { stageOptions, type EvidenceStages } from "./evidence-stages.js";

/**
 * Checks an edited sentence of an application answer against the profile facts it names, with the same evidence check as
 * `answerApplicationQuestion`: a sentence with no fact id, or one that is not in the profile, or that names a listed skill
 * its facts do not name, is `unsupported`; otherwise it is `supported` when the skill and synonym list confirms it. What the
 * list cannot tell goes through the embedding and judge stages when they can run (`similar`, `unsupported`, or `similar`
 * with the note when borderline), and stays `unchecked` without them.
 */
export async function recheckSentence(master: ProfileMaster, text: string, factIds: string[], stages?: EvidenceStages): Promise<AnswerSentence> {
  const facts = explanationFacts(master);
  const ids = checkFactIds(factIds, facts);
  const base = { text, factIds, factTexts: ids.texts };
  if (ids.status === "unsupported") return { ...base, status: "unsupported", problems: ["fact-not-in-profile"] };
  const joined = ids.texts.join("\n");
  if (unnamedSkills(text, joined).length > 0) return { ...base, status: "unsupported", problems: ["quote-not-supporting"] };
  const listed = checkTermSupport(text, joined);
  const options = stageOptions(stages);
  if (listed === "supported" || !options.similarity) return { ...base, status: listed, problems: [] };
  const { status, problems, note } = await checkClaimSupport(text, factIds, facts, options);
  return { ...base, status, problems, ...(note ? { note } : {}) };
}
