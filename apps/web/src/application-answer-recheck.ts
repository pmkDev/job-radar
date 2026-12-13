import { checkFactIds, checkTermSupport, explanationFacts, unnamedSkills, type AnswerSentence, type ProfileMaster } from "@job-radar/core";

/**
 * Checks an edited sentence of an application answer against the profile facts it names, on this device and with the
 * skill and synonym list only (no embedding or judge call): a sentence with no fact id, or one that is not in the
 * profile, or that names a listed skill its facts do not name, is `unsupported`; otherwise it is `supported` when the
 * list confirms it and `unchecked` when it cannot tell. The same rules as `answerApplicationQuestion`.
 */
export function recheckSentence(master: ProfileMaster, text: string, factIds: string[]): AnswerSentence {
  const ids = checkFactIds(factIds, explanationFacts(master));
  const base = { text, factIds, factTexts: ids.texts };
  if (ids.status === "unsupported") return { ...base, status: "unsupported", problems: ["fact-not-in-profile"] };
  const joined = ids.texts.join("\n");
  if (unnamedSkills(text, joined).length > 0) return { ...base, status: "unsupported", problems: ["quote-not-supporting"] };
  return { ...base, status: checkTermSupport(text, joined), problems: [] };
}
