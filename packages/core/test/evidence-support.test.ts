import { describe, expect, it } from "vitest";
import { checkClaimSupport, checkFactIds, checkTermSupport, fakeAiProvider, type AiTaskSetting, type Embedder } from "@job-radar/core";

/** Invented data only. */
const facts = new Map([
  ["pos-ops", "Ran the K8s clusters of the fleet tools team at Marblefield Example AG"],
  ["pos-lead", "Team Lead at Marblefield Example AG"],
]);
const thresholds = { version: 1, upper: 0.9, lower: 0.2 };
const judgeSetting: AiTaskSetting = { provider: "gemini", model: "gemini-3.5-flash", enabled: true, costLimitUsd: 0.5 };
const judgeAnswer = (supported: boolean) => JSON.stringify({ verdicts: [{ id: 1, supported }] });

/** The claim and the text get a fixed cosine, so the verdict depends on the thresholds only. */
const embedderWith = (cosine: number): Embedder => ({ model: "fixed", embed: async (texts) => texts.map((_, index) => (index % 2 === 0 ? [1, 0] : [cosine, Math.sqrt(1 - cosine * cosine)])) });

describe("checkFactIds", () => {
  it("is supported when every id exists and lists the texts", () => {
    expect(checkFactIds(["pos-lead"], facts)).toEqual({ status: "supported", missing: [], texts: ["Team Lead at Marblefield Example AG"] });
  });

  it("is unsupported and lists the ids that do not exist", () => {
    expect(checkFactIds(["pos-lead", "pos-none"], facts)).toMatchObject({ status: "unsupported", missing: ["pos-none"] });
  });

  it("is unsupported without any id", () => {
    expect(checkFactIds([], facts).status).toBe("unsupported");
  });
});

describe("checkTermSupport", () => {
  it("is supported through a synonym and unchecked when the list cannot tell", () => {
    expect(checkTermSupport("Kubernetes", "Ran the K8s clusters")).toBe("supported");
    expect(checkTermSupport("Mentoring", "Ran the K8s clusters")).toBe("unchecked");
  });
});

describe("checkClaimSupport", () => {
  it("supports a claim whose term a fact names through a synonym", async () => {
    const result = await checkClaimSupport("Kubernetes", ["pos-ops"], facts);
    expect(result).toMatchObject({ status: "supported", problems: [], missingFactIds: [] });
  });

  it("makes a claim unsupported when a fact id does not exist", async () => {
    const result = await checkClaimSupport("Kubernetes", ["pos-ops", "pos-none"], facts);
    expect(result).toMatchObject({ status: "unsupported", problems: ["fact-not-in-profile"], missingFactIds: ["pos-none"] });
  });

  it("leaves a term the list cannot decide unchecked without an embedder", async () => {
    expect(await checkClaimSupport("Mentoring", ["pos-lead"], facts)).toMatchObject({ status: "unchecked", problems: [] });
  });

  it("marks a claim similar at or above the upper threshold and unsupported below the lower one", async () => {
    expect((await checkClaimSupport("Mentoring", ["pos-lead"], facts, { similarity: { embedder: embedderWith(0.95), thresholds } })).status).toBe("similar");
    expect(await checkClaimSupport("Mentoring", ["pos-lead"], facts, { similarity: { embedder: embedderWith(0.1), thresholds } })).toMatchObject({ status: "unsupported", problems: ["quote-not-similar"] });
  });

  it("keeps the claim unchecked when the embedder fails", async () => {
    const failing: Embedder = { model: "broken", embed: async () => { throw new Error("down"); } };
    expect((await checkClaimSupport("Mentoring", ["pos-lead"], facts, { similarity: { embedder: failing, thresholds } })).status).toBe("unchecked");
  });

  it("sends a borderline claim to a calibrated judge, whose answer decides", async () => {
    const similarity = { embedder: embedderWith(0.6), thresholds };
    const yes = fakeAiProvider({ structured: [judgeAnswer(true)] });
    const supported = await checkClaimSupport("Mentoring", ["pos-lead"], facts, { similarity, judge: { provider: yes.provider, setting: judgeSetting, calibration: "calibrated" } });
    expect(supported).toMatchObject({ status: "supported", problems: [], judge: { outcome: "judged", model: "gemini-3.5-flash" } });
    expect(supported.note).toBeUndefined();
    const no = fakeAiProvider({ structured: [judgeAnswer(false)] });
    expect(await checkClaimSupport("Mentoring", ["pos-lead"], facts, { similarity, judge: { provider: no.provider, setting: judgeSetting, calibration: "calibrated" } })).toMatchObject({ status: "unsupported", problems: ["quote-not-supporting"] });
  });

  it("leaves a borderline claim similar with the note, and asks no judge, when it is not calibrated or off", async () => {
    const similarity = { embedder: embedderWith(0.6), thresholds };
    const fake = fakeAiProvider({ structured: [judgeAnswer(true)] });
    const uncalibrated = await checkClaimSupport("Mentoring", ["pos-lead"], facts, { similarity, judge: { provider: fake.provider, setting: judgeSetting, calibration: "not-calibrated" } });
    expect(uncalibrated).toMatchObject({ status: "similar", note: "not-fully-checked", judge: { outcome: "skipped", reason: "not-calibrated" } });
    expect(await checkClaimSupport("Mentoring", ["pos-lead"], facts, { similarity })).toMatchObject({ status: "similar", note: "not-fully-checked", judge: { outcome: "skipped", reason: "off" } });
    expect(fake.requests).toHaveLength(0);
  });

  it("rejects invalid thresholds before any request", async () => {
    await expect(checkClaimSupport("Mentoring", ["pos-lead"], facts, { similarity: { embedder: embedderWith(0.6), thresholds: { version: 1, upper: 0.2, lower: 0.9 } } })).rejects.toMatchObject({ code: "INVALID_OPTION" });
  });
});
