import { explanationStoreOn, fakeAiProvider, memoryDocumentStore, parseProfile, PROFILE_SCHEMA_VERSION, explainFitCached, JobRadarError, type AiTaskSetting, type ProfileVariant } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { planExplanationBatch, runExplanationBatch, type BatchPosting } from "../src/explanation-batch.js";

const variant = (id: string): ProfileVariant => ({ id, label: `Variant ${id}`, targetRole: `Role ${id}`, rolePresets: [], skillWeights: [], conditions: {}, factIds: ["skill-ts"] });
const lead = variant("lead");
const platform = variant("platform");
const master = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "batch-tests",
  profileVersion: 1,
  master: { positions: [], skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }], languages: [], education: [], certifications: [], contact: [] },
  variants: [lead, platform],
}).master;

const setting: AiTaskSetting = { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 100 };
const postings: BatchPosting[] = [
  { id: "board:1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH" },
  { id: "board:2", title: "Data Analyst", company: "Globex Example" },
  { id: "board:3", title: "Site Reliability Engineer", company: "Initech Example" },
];
const TEXT = "Must-haves\nTypeScript: You have worked with TypeScript.";
const loadText = async (id: string) => `${TEXT} (${id})`;
const answer = (score: number) => JSON.stringify({ mustHavesMet: [], mustHavesMissing: [], niceToHavesMet: [], niceToHavesMissing: [], impression: "Fine.", score });

function setup(overrides: { setting?: AiTaskSetting; load?: (id: string) => Promise<string> } = {}) {
  const store = explanationStoreOn(memoryDocumentStore());
  const input = { postings, variants: [lead, platform], master, setting: overrides.setting ?? setting, uiLanguage: "en", store, profileVersion: 1, loadText: overrides.load ?? loadText };
  return { store, input };
}

describe("planning an explanation batch", () => {
  it("plans every posting and variant pair with one estimate for all calls", async () => {
    const { input } = setup();
    const plan = await planExplanationBatch(input);
    expect(plan.pairs).toHaveLength(6);
    expect(plan.stored).toHaveLength(0);
    if (plan.cost?.status === "disabled" || plan.cost === undefined) throw new Error("expected a priced plan");
    expect(plan.cost.estimate.calls).toBe(6);
    expect(plan.cost.estimate.costUsd).toBeGreaterThan(0);
  });

  it("skips pairs with a valid stored explanation and does not count them in the estimate", async () => {
    const { input, store } = setup();
    const fake = fakeAiProvider({ structured: [answer(77)] });
    const first = planExplanationBatch({ ...input, postings: [postings[0]!], variants: [lead] });
    const one = (await first).pairs[0]!;
    await explainFitCached(fake.provider, { model: setting.model, variant: lead, master, posting: { title: one.posting.title, company: one.posting.company, text: one.text }, uiLanguage: "en" }, { store, postingId: one.posting.id, profileVersion: 1 });
    const plan = await planExplanationBatch(input);
    expect(plan.pairs).toHaveLength(5);
    expect(plan.stored).toEqual([{ postingId: "board:1", variantId: "lead", score: 77 }]);
    if (plan.cost?.status === "disabled" || plan.cost === undefined) throw new Error("expected a priced plan");
    expect(plan.cost.estimate.calls).toBe(5);
  });

  it("has no cost when every pair is stored", async () => {
    const { input, store } = setup();
    const fake = fakeAiProvider({ structured: [answer(60)] });
    const plan = await planExplanationBatch({ ...input, postings: [postings[0]!], variants: [lead] });
    const pair = plan.pairs[0]!;
    await explainFitCached(fake.provider, { model: setting.model, variant: lead, master, posting: { title: pair.posting.title, company: pair.posting.company, text: pair.text }, uiLanguage: "en" }, { store, postingId: pair.posting.id, profileVersion: 1 });
    const again = await planExplanationBatch({ ...input, postings: [postings[0]!], variants: [lead] });
    expect(again.pairs).toHaveLength(0);
    expect(again.cost).toBeUndefined();
    expect(again.stored).toHaveLength(1);
  });

  it("asks first when the whole batch is above the limit although one call is not", async () => {
    const one = await planExplanationBatch({ ...setup().input, postings: [postings[0]!], variants: [lead] });
    if (one.cost?.status !== "within-limit") throw new Error("expected within limit");
    const limit = one.cost.estimate.costUsd! * 2.5;
    const { input } = setup({ setting: { ...setting, costLimitUsd: limit } });
    const single = await planExplanationBatch({ ...input, postings: [postings[0]!], variants: [lead] });
    expect(single.cost?.status).toBe("within-limit");
    const batch = await planExplanationBatch(input);
    expect(batch.cost?.status).toBe("needs-confirmation");
  });

  it("asks first when the model has no known price", async () => {
    const { input } = setup({ setting: { ...setting, model: "unpriced-model-x" } });
    const plan = await planExplanationBatch(input);
    expect(plan.cost?.status).toBe("needs-confirmation");
  });

  it("reports a disabled task", async () => {
    const { input } = setup({ setting: { ...setting, enabled: false } });
    expect((await planExplanationBatch(input)).cost?.status).toBe("disabled");
  });

  it("loads a text first and lists a posting whose text cannot be loaded without dropping the others", async () => {
    const { input } = setup({ load: async (id) => (id === "board:2" ? Promise.reject(new JobRadarError("BOARD_NOT_FOUND", "The board did not answer")) : loadText(id)) });
    const plan = await planExplanationBatch(input);
    expect(plan.pairs.map(({ posting }) => posting.id)).not.toContain("board:2");
    expect(plan.pairs).toHaveLength(4);
    expect(plan.failures).toEqual([{ postingId: "board:2", title: "Data Analyst", reason: "The board did not answer" }]);
  });

  it("treats a loader that throws, or returns an empty text, as a failure", async () => {
    const { input } = setup({
      load: (id) => {
        if (id === "board:1") throw new Error("boom");
        return Promise.resolve(id === "board:2" ? "  " : TEXT);
      },
    });
    const plan = await planExplanationBatch(input);
    expect(plan.failures.map(({ postingId }) => postingId)).toEqual(["board:1", "board:2"]);
    expect(plan.pairs).toHaveLength(2);
  });

  it("stops loading texts when the signal is aborted", async () => {
    const { input } = setup();
    const controller = new AbortController();
    const loaded: string[] = [];
    await planExplanationBatch({
      ...input,
      signal: controller.signal,
      loadText: async (id) => {
        loaded.push(id);
        controller.abort();
        return TEXT;
      },
    });
    expect(loaded).toEqual(["board:1"]);
  });

  it("loads no text when it is aborted before it starts", async () => {
    const { input } = setup();
    const controller = new AbortController();
    controller.abort();
    const loaded: string[] = [];
    await planExplanationBatch({ ...input, signal: controller.signal, loadText: async (id) => (loaded.push(id), TEXT) });
    expect(loaded).toEqual([]);
  });

  it("fails fast on an invalid UI language, before any text is loaded", async () => {
    const { input } = setup();
    const loaded: string[] = [];
    await expect(planExplanationBatch({ ...input, uiLanguage: "not a language", loadText: async (id) => (loaded.push(id), TEXT) })).rejects.toMatchObject({ code: "INVALID_OPTION" });
    expect(loaded).toEqual([]);
  });
});

describe("running an explanation batch", () => {
  const pairsOf = async () => (await planExplanationBatch(setup().input)).pairs;

  it("explains every pair in order, reporting progress", async () => {
    const pairs = await pairsOf();
    const progress: string[] = [];
    const outcome = await runExplanationBatch({ pairs, explain: async (pair) => ({ score: pair.variant.id === "lead" ? 80 : 40 }), onProgress: ({ done, total }) => progress.push(`${done}/${total}`) });
    expect(outcome.explained).toHaveLength(6);
    expect(outcome.failed).toHaveLength(0);
    expect(outcome.stopped).toBe(false);
    expect(progress).toEqual(["0/6", "1/6", "2/6", "3/6", "4/6", "5/6", "6/6"]);
  });

  it("stops between pairs and keeps what was done", async () => {
    const pairs = await pairsOf();
    const controller = new AbortController();
    const done: string[] = [];
    const outcome = await runExplanationBatch({
      pairs,
      signal: controller.signal,
      explain: async (pair) => {
        done.push(`${pair.posting.id}/${pair.variant.id}`);
        if (done.length === 2) controller.abort();
        return { score: 50 };
      },
    });
    expect(done).toHaveLength(2);
    expect(outcome.stopped).toBe(true);
    expect(outcome.explained).toHaveLength(2);
    expect(outcome.remaining).toBe(4);
  });

  it("lists a failed pair with its reason and goes on with the others", async () => {
    const pairs = await pairsOf();
    const outcome = await runExplanationBatch({
      pairs,
      explain: async (pair) => {
        if (pair.posting.id === "board:2" && pair.variant.id === "lead") throw new JobRadarError("INVALID_MODEL_OUTPUT", "The model answered with an invalid verdict");
        return { score: 70 };
      },
    });
    expect(outcome.explained).toHaveLength(5);
    expect(outcome.failed).toEqual([{ postingId: "board:2", variantId: "lead", title: "Data Analyst", reason: "The model answered with an invalid verdict" }]);
    expect(outcome.stopped).toBe(false);
  });

  it("stores each explanation as it comes, so that a stopped batch keeps them", async () => {
    const { input, store } = setup();
    const { pairs } = await planExplanationBatch(input);
    const fake = fakeAiProvider({ structured: [answer(61), answer(62), answer(63), answer(64), answer(65), answer(66)] });
    const controller = new AbortController();
    let count = 0;
    await runExplanationBatch({
      pairs,
      signal: controller.signal,
      explain: async (pair) => {
        const result = await explainFitCached(fake.provider, { model: setting.model, variant: pair.variant, master, posting: { title: pair.posting.title, company: pair.posting.company, text: pair.text }, uiLanguage: "en" }, { store, postingId: pair.posting.id, profileVersion: 1 });
        if (++count === 3) controller.abort();
        return { score: result.explanation.score, ...(result.cacheFailed ? { cacheFailed: true as const } : {}) };
      },
    });
    const next = await planExplanationBatch(input);
    expect(next.stored).toHaveLength(3);
    expect(next.pairs).toHaveLength(3);
  });
});
