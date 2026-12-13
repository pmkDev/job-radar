import { describe, expect, it } from "vitest";
import { explainFit, fakeAiProvider, parseFitExplanation, planJudge, planJudgeBand, type AiTaskSetting, type Embedder, type JudgeCalibration, type ProfileMaster, type ProfileVariant } from "@job-radar/core";

/** Invented data only. */
const master: ProfileMaster = {
  positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
  skills: [],
  languages: [],
  education: [],
  certifications: [],
  contact: [],
};
const variant: ProfileVariant = { id: "lead", label: "Lead", targetRole: "Engineering Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead"] };
const posting = { title: "Fleet Tools Lead", company: "Brightloom Example GmbH", text: "You mentor juniors. You plan the roadmap. You know K8s." };
const options = { model: "claude-sonnet-5-5", variant, master, posting, uiLanguage: "en" };
const thresholds = { version: 1, upper: 0.9, lower: 0.2 };

const statement = (requirement: string, quote: string) => ({ requirement, quote, factId: "pos-lead" });
const verdictOf = (mustHavesMet: object[]) => JSON.stringify({ mustHavesMet, mustHavesMissing: [], niceToHavesMet: [], niceToHavesMissing: [], impression: "Fine.", score: 70 });
const judgeAnswer = (...supported: boolean[]) => JSON.stringify({ verdicts: supported.map((value, index) => ({ id: index + 1, supported: value })) });

/** Every claim and quote get a cosine of 0.6: between the thresholds, so every undecided statement is borderline. */
const borderlineEmbedder: Embedder = { model: "fixed", embed: async (texts) => texts.map((_, index) => (index % 2 === 0 ? [1, 0] : [0.6, 0.8])) };

const judgeSetting: AiTaskSetting = { provider: "gemini", model: "gemini-3.5-flash", enabled: true, costLimitUsd: 0.5 };
const twoStatements = verdictOf([statement("Mentoring", "You mentor juniors"), statement("Roadmap planning", "You plan the roadmap")]);

function run(judge: { answers: string[]; setting?: AiTaskSetting; calibration: JudgeCalibration } | undefined, explanationAnswer = twoStatements) {
  const explainer = fakeAiProvider({ structured: [explanationAnswer] });
  const judgeFake = fakeAiProvider({ structured: judge?.answers ?? [] });
  return explainFit(explainer.provider, {
    ...options,
    similarity: { embedder: borderlineEmbedder, thresholds },
    ...(judge ? { judge: { provider: judgeFake.provider, setting: judge.setting ?? judgeSetting, calibration: judge.calibration } } : {}),
  }).then((explanation) => ({ explanation, judgeRequests: judgeFake.requests }));
}

describe("the judge stage", () => {
  it("lets a calibrated judge set the status of borderline statements, supported or unsupported", async () => {
    const { explanation, judgeRequests } = await run({ answers: [judgeAnswer(true, false)], calibration: "calibrated" });
    expect(explanation.mustHavesMet.map(({ status }) => status)).toEqual(["supported", "unsupported"]);
    expect(explanation.mustHavesMet.map(({ note }) => note)).toEqual([undefined, undefined]);
    expect(explanation.mustHavesMet[1]?.problems).toEqual(["quote-not-supporting"]);
    expect(explanation.judge).toEqual({ outcome: "judged", model: "gemini-3.5-flash" });
    expect(judgeRequests).toHaveLength(1);
  });

  it("sends only the borderline statements to the judge", async () => {
    // "K8s" is decided by the synonym list, "Kubernetes" is not asked; only the two borderline ones go.
    const answer = verdictOf([statement("Kubernetes", "You know K8s"), statement("Mentoring", "You mentor juniors")]);
    const { explanation, judgeRequests } = await run({ answers: [judgeAnswer(true)], calibration: "calibrated" }, answer);
    expect(explanation.mustHavesMet.map(({ status }) => status)).toEqual(["supported", "supported"]);
    expect(judgeRequests).toHaveLength(1);
    const prompt = (judgeRequests[0] as { prompt: string }).prompt;
    expect(prompt).toContain("Mentoring");
    expect(prompt).not.toContain("Kubernetes");
  });

  it("makes no judge call and falls back to similar with the note when the judge is not calibrated", async () => {
    const { explanation, judgeRequests } = await run({ answers: [judgeAnswer(true, true)], calibration: "not-calibrated" });
    expect(explanation.mustHavesMet.map(({ status, note }) => [status, note])).toEqual([["similar", "not-fully-checked"], ["similar", "not-fully-checked"]]);
    expect(explanation.judge).toEqual({ outcome: "skipped", reason: "not-calibrated" });
    expect(judgeRequests).toHaveLength(0);
  });

  it("makes no judge call when the judge task is off or no judge is given", async () => {
    const off = await run({ answers: [judgeAnswer(true, true)], setting: { ...judgeSetting, enabled: false }, calibration: "calibrated" });
    expect(off.explanation.mustHavesMet.every(({ status, note }) => status === "similar" && note === "not-fully-checked")).toBe(true);
    expect(off.explanation.judge).toEqual({ outcome: "skipped", reason: "off" });
    expect(off.judgeRequests).toHaveLength(0);
    const none = await run(undefined);
    expect(none.explanation.mustHavesMet.map(({ note }) => note)).toEqual(["not-fully-checked", "not-fully-checked"]);
    expect(none.explanation.judge).toEqual({ outcome: "skipped", reason: "off" });
  });

  it("never turns a statement into supported when the judge fails, and keeps the explanation", async () => {
    for (const answers of [[], ["not json", "still not json"], [judgeAnswer(true)], [JSON.stringify({ verdicts: [{ id: 1, supported: true }, { id: 1, supported: true }] })]]) {
      const { explanation } = await run({ answers, calibration: "calibrated" });
      expect(explanation.mustHavesMet.map(({ status, note }) => [status, note])).toEqual([["similar", "not-fully-checked"], ["similar", "not-fully-checked"]]);
      expect(explanation.judge).toMatchObject({ outcome: "failed", model: "gemini-3.5-flash" });
      expect(explanation.score).toBe(70);
    }
  });

  it("makes no judge call when its estimate is above the judge task's limit", async () => {
    const { explanation, judgeRequests } = await run({ answers: [judgeAnswer(true, true)], setting: { ...judgeSetting, costLimitUsd: 0 }, calibration: "calibrated" });
    expect(explanation.judge).toEqual({ outcome: "skipped", reason: "over-limit" });
    expect(explanation.mustHavesMet[0]?.note).toBe("not-fully-checked");
    expect(judgeRequests).toHaveLength(0);
  });

  it("reports nothing about the judge when no statement is borderline", async () => {
    const { explanation } = await run({ answers: [], calibration: "calibrated" }, verdictOf([statement("Kubernetes", "You know K8s")]));
    expect(explanation.judge).toBeUndefined();
  });

  it("plans the judge's cost with the judge task's setting and limit", () => {
    const pairs = [{ claim: "Mentoring", quote: "You mentor juniors" }];
    expect(planJudge(judgeSetting, pairs)).toMatchObject({ task: "judge", status: "within-limit", limitUsd: 0.5 });
    expect(planJudge({ ...judgeSetting, enabled: false }, pairs).status).toBe("disabled");
    expect(planJudge({ ...judgeSetting, costLimitUsd: 0 }, pairs).status).toBe("needs-confirmation");
  });

  it("keeps the note and the judge report through the stored form", async () => {
    const { explanation } = await run({ answers: [], calibration: "not-calibrated" });
    expect(parseFitExplanation(JSON.parse(JSON.stringify(explanation)))).toEqual(explanation);
    const judged = (await run({ answers: [judgeAnswer(true, false)], calibration: "calibrated" })).explanation;
    expect(parseFitExplanation(JSON.parse(JSON.stringify(judged)))).toEqual(judged);
  });
});

describe("planning the judge band of a CV or an answer", () => {
  const stage = (calibration: JudgeCalibration, setting: AiTaskSetting = judgeSetting) => ({ provider: fakeAiProvider().provider, setting, calibration });

  it("plans one call of the judge task for the worst case, and none while the judge cannot be asked", () => {
    const plan = planJudgeBand(stage("calibrated"), 10);
    expect(plan).toMatchObject({ task: "judge", status: "within-limit" });
    expect(plan && plan.status !== "disabled" ? plan.estimate.calls : 0).toBe(1);
    expect(planJudgeBand(stage("not-calibrated"), 10)).toBeUndefined();
    expect(planJudgeBand(stage("calibrated", { ...judgeSetting, enabled: false }), 10)).toBeUndefined();
    expect(planJudgeBand(undefined, 10)).toBeUndefined();
    expect(planJudgeBand(stage("calibrated"), 0)).toBeUndefined();
  });

  it("is above the limit of the judge task when that is tiny, which makes the stage skip, not ask", () => {
    expect(planJudgeBand(stage("calibrated", { ...judgeSetting, costLimitUsd: 0 }), 40)?.status).toBe("needs-confirmation");
  });
});
