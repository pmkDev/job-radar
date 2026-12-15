import { describe, expect, it } from "vitest";
import {
  EXPLANATION_PROMPT_VERSION,
  explainFitCached,
  explanationCacheKey,
  explanationKeyFor,
  explanationStoreOn,
  explanationTextHash,
  fakeAiProvider,
  memoryDocumentStore,
  parseExplanationDataset,
  latestStoredExplanation,
  storedExplanation,
  type AiCallRecord,
  type DocumentStore,
  type ExplanationCacheKeyInput,
  type ExplanationCacheOptions,
  type ExplanationDataset,
  type ExplanationStore,
  type FitExplanation,
  type ProfileMaster,
  type ProfileVariant,
} from "@job-radar/core";

/** Invented data only. */
const master: ProfileMaster = {
  positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
  skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }],
  languages: [],
  education: [],
  certifications: [],
  contact: [],
};
const variant: ProfileVariant = { id: "lead", label: "Lead", targetRole: "Engineering Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead", "skill-ts"] };
const posting = { title: "Fleet Tools Lead", company: "Brightloom Example GmbH", text: "People leadership: You have led a team of engineers for at least a year." };
const options = { model: "model-one", variant, master, posting, uiLanguage: "en" };

const answer = (score = 80): string =>
  JSON.stringify({
    mustHavesMet: [{ requirement: "Leadership", quote: "led a team of engineers", factId: "pos-lead" }],
    mustHavesMissing: [],
    niceToHavesMet: [],
    niceToHavesMissing: [],
    impression: "A close fit.",
    score,
  });

const keyInput: ExplanationCacheKeyInput = { postingId: "p1", textHash: "abc", profileVersion: 1, variantId: "v1", promptVersion: "explanation@1", model: "m1" };

const explanation = (changes: Partial<FitExplanation> = {}): FitExplanation => ({
  mustHavesMet: [{ requirement: "Leadership", quote: "led a team", factId: "pos-lead", factText: "position Team Lead", quoteRange: { start: 4, end: 14 }, status: "unchecked", problems: [] }],
  mustHavesMissing: ["Customer success"],
  niceToHavesMet: [{ requirement: "TypeScript", quote: "TypeScript", factId: "skill-made-up", status: "unsupported", problems: ["fact-not-in-profile"] }],
  niceToHavesMissing: [],
  suggestedSkills: [
    { skill: "Mentoring", reason: "Led a team of engineers.", quote: "mentor junior engineers", quoteRange: { start: 30, end: 53 }, quoteInPosting: true },
    { skill: "Budgeting", reason: "Ran a team.", quote: "owns the budget", quoteInPosting: false },
  ],
  impression: "A close fit.",
  score: 80,
  promptVersion: "explanation@1",
  model: "m1",
  textCut: false,
  usage: { inputTokens: 900, outputTokens: 200 },
  ...changes,
});

describe("explanationCacheKey", () => {
  it("is the same for the same input", () => {
    expect(explanationCacheKey({ ...keyInput })).toBe(explanationCacheKey(keyInput));
  });

  it.each<[string, Partial<ExplanationCacheKeyInput>]>([
    ["the posting", { postingId: "p2" }],
    ["the text", { textHash: "abd" }],
    ["the profile version", { profileVersion: 2 }],
    ["the variant", { variantId: "v2" }],
    ["the prompt version", { promptVersion: "explanation@2" }],
    ["the model", { model: "m2" }],
  ])("is another key when %s changes", (_part, change) => {
    expect(explanationCacheKey({ ...keyInput, ...change })).not.toBe(explanationCacheKey(keyInput));
  });

  it("does not run neighbouring parts together", () => {
    expect(explanationCacheKey({ ...keyInput, postingId: "a|1", variantId: "b" })).not.toBe(explanationCacheKey({ ...keyInput, postingId: "a", variantId: "1|b" }));
  });

  it("differs from the keys of the rerank cache", () => {
    expect(explanationCacheKey(keyInput).startsWith("explanation|")).toBe(true);
  });
});

describe("explanationTextHash", () => {
  it("changes with the text the model gets to see and with nothing else", () => {
    expect(explanationTextHash("one text")).toBe(explanationTextHash("one text"));
    expect(explanationTextHash("one text")).not.toBe(explanationTextHash("another text"));
    // Only the start is sent, so a change beyond the limit changes nothing the explanation relies on.
    const start = "x".repeat(12000);
    expect(explanationTextHash(`${start}tail one`)).toBe(explanationTextHash(`${start}tail two`));
  });
});

describe("the explanation store", () => {
  const store = (): ExplanationStore => explanationStoreOn(memoryDocumentStore());

  it("holds nothing at first", async () => {
    await expect(store().get(keyInput)).resolves.toBeUndefined();
    await expect(store().dataset()).resolves.toEqual({ schemaVersion: 1, explanations: [] });
  });

  it("returns what was put under the same key, and nothing under another", async () => {
    const s = store();
    await s.put({ ...keyInput, explanation: explanation() });
    await expect(s.get(keyInput)).resolves.toEqual(explanation());
    for (const change of [{ postingId: "p2" }, { textHash: "abd" }, { profileVersion: 2 }, { variantId: "v2" }, { promptVersion: "explanation@2" }, { model: "m2" }]) {
      await expect(s.get({ ...keyInput, ...change })).resolves.toBeUndefined();
    }
  });

  it("replaces the explanation under a key", async () => {
    const s = store();
    await s.put({ ...keyInput, explanation: explanation({ score: 10 }) });
    await s.put({ ...keyInput, explanation: explanation({ score: 90 }) });
    expect((await s.get(keyInput))?.score).toBe(90);
    expect((await s.dataset()).explanations).toHaveLength(1);
  });

  it("refuses to put an explanation that does not belong to its key", async () => {
    await expect(store().put({ ...keyInput, explanation: explanation({ model: "other" }) })).rejects.toMatchObject({ code: "INVALID_EXPLANATION" });
    await expect(store().put({ ...keyInput, explanation: explanation({ promptVersion: "explanation@0" }) })).rejects.toMatchObject({ code: "INVALID_EXPLANATION" });
  });

  it("reads a damaged stored entry as missing and leaves it out of the dataset", async () => {
    const documents = memoryDocumentStore();
    const s = explanationStoreOn(documents);
    await s.put({ ...keyInput, explanation: explanation() });
    await s.put({ ...keyInput, postingId: "p2", explanation: explanation() });
    const [id] = await documents.ids();
    await documents.put(id!, { not: "an entry" });
    const results = await Promise.all([s.get(keyInput), s.get({ ...keyInput, postingId: "p2" })]);
    expect(results.filter((found) => found !== undefined)).toHaveLength(1);
    expect((await s.dataset()).explanations).toHaveLength(1);
  });

  it("exports the dataset and restores it into an empty store", async () => {
    const source = store();
    await source.put({ ...keyInput, explanation: explanation() });
    await source.put({ ...keyInput, variantId: "v2", explanation: explanation({ score: 33 }) });
    const text = JSON.stringify(await source.dataset());

    const target = store();
    await target.replaceDataset(parseExplanationDataset(JSON.parse(text)));

    await expect(target.get(keyInput)).resolves.toEqual(explanation());
    expect((await target.get({ ...keyInput, variantId: "v2" }))?.score).toBe(33);
  });

  it("replaces what it holds with the dataset", async () => {
    const s = store();
    await s.put({ ...keyInput, postingId: "old", explanation: explanation() });
    await s.replaceDataset({ schemaVersion: 1, explanations: [{ ...keyInput, explanation: explanation() }] });
    await expect(s.get({ ...keyInput, postingId: "old" })).resolves.toBeUndefined();
    await expect(s.get(keyInput)).resolves.toEqual(explanation());
  });

  it("changes nothing when the dataset is invalid", async () => {
    const s = store();
    await s.put({ ...keyInput, explanation: explanation({ score: 55 }) });
    const bad = { schemaVersion: 1, explanations: [{ ...keyInput, postingId: "p9", explanation: explanation() }, { ...keyInput, postingId: "p8", explanation: explanation({ score: 500 }) }] } as ExplanationDataset;
    await expect(s.replaceDataset(bad)).rejects.toMatchObject({ code: "INVALID_EXPLANATION" });
    expect((await s.dataset()).explanations.map((entry) => entry.postingId)).toEqual(["p1"]);
  });
});

describe("parseExplanationDataset", () => {
  const dataset = (change: (entry: Record<string, unknown>) => void = () => undefined, extra: Record<string, unknown> = {}) => {
    const entry = structuredClone({ ...keyInput, explanation: explanation() }) as unknown as Record<string, unknown>;
    change(entry);
    return { schemaVersion: 1, explanations: [entry], ...extra };
  };
  const explanationOf = (entry: Record<string, unknown>) => entry["explanation"] as Record<string, unknown>;

  it("accepts a valid dataset unchanged", () => {
    expect(parseExplanationDataset(dataset())).toEqual({ schemaVersion: 1, explanations: [{ ...keyInput, explanation: explanation() }] });
  });

  it.each<[string, unknown]>([
    ["no object", "text"],
    ["a newer schema version", dataset(() => undefined, { schemaVersion: 2 })],
    ["an unknown field of the dataset", dataset(() => undefined, { extra: true })],
    ["an unknown field of an entry", dataset((entry) => (entry["extra"] = 1))],
    ["no list", { schemaVersion: 1, explanations: "none" }],
    ["a profile version of zero", dataset((entry) => (entry["profileVersion"] = 0))],
    ["an empty model", dataset((entry) => (entry["model"] = ""))],
    ["a model that differs from the explanation's", dataset((entry) => (explanationOf(entry)["model"] = "other"))],
    ["a prompt version that differs from the explanation's", dataset((entry) => (explanationOf(entry)["promptVersion"] = "explanation@0"))],
    ["a score above 100", dataset((entry) => (explanationOf(entry)["score"] = 101))],
    ["a score that is no whole number", dataset((entry) => (explanationOf(entry)["score"] = 80.5))],
    ["a statement without a quote", dataset((entry) => delete (explanationOf(entry)["mustHavesMet"] as Record<string, unknown>[])[0]!["quote"])],
    ["an unknown statement status", dataset((entry) => ((explanationOf(entry)["mustHavesMet"] as Record<string, unknown>[])[0]!["status"] = "plausible"))],
    ["a supported statement with problems", dataset((entry) => {
      const first = (explanationOf(entry)["mustHavesMet"] as Record<string, unknown>[])[0]!;
      first["status"] = "supported";
      first["problems"] = ["quote-not-in-posting"];
    })],
    ["an unchecked statement with problems", dataset((entry) => ((explanationOf(entry)["mustHavesMet"] as Record<string, unknown>[])[0]!["problems"] = ["quote-not-in-posting"]))],
    ["an unsupported statement without a problem", dataset((entry) => ((explanationOf(entry)["niceToHavesMet"] as Record<string, unknown>[])[0]!["problems"] = []))],
    ["an unknown problem", dataset((entry) => ((explanationOf(entry)["niceToHavesMet"] as Record<string, unknown>[])[0]!["problems"] = ["bad"]))],
    ["a missing list that holds a number", dataset((entry) => (explanationOf(entry)["mustHavesMissing"] = [3]))],
    ["an impression that is no text", dataset((entry) => (explanationOf(entry)["impression"] = 7))],
    ["no textCut flag", dataset((entry) => delete explanationOf(entry)["textCut"])],
    ["usage with a negative count", dataset((entry) => (explanationOf(entry)["usage"] = { inputTokens: -1, outputTokens: 1 }))],
    ["a suggested skill without a reason", dataset((entry) => delete (explanationOf(entry)["suggestedSkills"] as Record<string, unknown>[])[0]!["reason"])],
    ["a suggested skill whose quote is in the posting but has no range", dataset((entry) => delete (explanationOf(entry)["suggestedSkills"] as Record<string, unknown>[])[0]!["quoteRange"])],
    ["a suggested skill with a range but a quote that is not in the posting", dataset((entry) => ((explanationOf(entry)["suggestedSkills"] as Record<string, unknown>[])[1]!["quoteRange"] = { start: 1, end: 4 }))],
    ["a suggested skill with an unknown field", dataset((entry) => ((explanationOf(entry)["suggestedSkills"] as Record<string, unknown>[])[0]!["confirmed"] = true))],
    ["suggested skills that are no list", dataset((entry) => (explanationOf(entry)["suggestedSkills"] = "none"))],
    ["an invalid quote range", dataset((entry) => ((explanationOf(entry)["mustHavesMet"] as Record<string, unknown>[])[0]!["quoteRange"] = { start: 9, end: 2 }))],
  ])("rejects %s", (_name, value) => {
    expect(() => parseExplanationDataset(value)).toThrowError(expect.objectContaining({ code: "INVALID_EXPLANATION" }));
  });

  it("reads an explanation stored without suggested skills as one with none", () => {
    const old = dataset((entry) => delete explanationOf(entry)["suggestedSkills"]);
    expect(parseExplanationDataset(old).explanations[0]?.explanation.suggestedSkills).toEqual([]);
  });

  it("keeps the statuses of the embedding stage: similar, and unsupported because the quote is not similar", () => {
    const stored = explanation({
      mustHavesMet: [{ requirement: "Planning", quote: "You plan", factId: "pos-lead", status: "similar", problems: [] }],
      niceToHavesMet: [{ requirement: "Mentoring", quote: "You run Docker", factId: "pos-lead", status: "unsupported", problems: ["quote-not-similar"] }],
    });
    const entry = { ...keyInput, explanation: stored };
    expect(parseExplanationDataset({ schemaVersion: 1, explanations: [entry] }).explanations).toEqual([entry]);
  });

  it("rejects the same key twice, and names the field at fault", () => {
    const one = dataset().explanations[0];
    expect(() => parseExplanationDataset({ schemaVersion: 1, explanations: [one, one] })).toThrowError(expect.objectContaining({ code: "INVALID_EXPLANATION" }));
    expect(() => parseExplanationDataset(dataset((entry) => (explanationOf(entry)["score"] = 101)))).toThrowError(/explanations\[0\]\.explanation\.score/);
  });
});

describe("explainFitCached", () => {
  const setup = (structured: string[] = [answer(), answer(), answer(), answer(), answer()]) => {
    const fake = fakeAiProvider({ structured });
    const cache: ExplanationCacheOptions = { store: explanationStoreOn(memoryDocumentStore()), postingId: "p1", profileVersion: 1 };
    return { fake, cache };
  };

  it("asks the provider once and shows the stored verdict afterwards without a call", async () => {
    const { fake, cache } = setup();
    const first = await explainFitCached(fake.provider, options, cache);
    const second = await explainFitCached(fake.provider, options, cache);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.explanation).toEqual(first.explanation);
    expect(fake.requests).toHaveLength(1);
    await expect(storedExplanation(cache, options)).resolves.toEqual(first.explanation);
  });

  it.each<[string, (o: typeof options) => typeof options, Partial<ExplanationCacheOptions>]>([
    ["the posting", (o) => o, { postingId: "p2" }],
    ["the text", (o) => ({ ...o, posting: { ...o.posting, text: `${o.posting.text} It now needs more.` } }), {}],
    ["the profile version", (o) => o, { profileVersion: 2 }],
    ["the variant", (o) => ({ ...o, variant: { ...o.variant, id: "other" } }), {}],
    ["the model", (o) => ({ ...o, model: "model-two" }), {}],
  ])("makes the stored verdict unused when %s changes, and runs again", async (_part, changeOptions, changeCache) => {
    const { fake, cache } = setup();
    await explainFitCached(fake.provider, options, cache);
    const changed = { ...cache, ...changeCache };
    await expect(storedExplanation(changed, changeOptions(options))).resolves.toBeUndefined();
    const again = await explainFitCached(fake.provider, changeOptions(options), changed);
    expect(again.cached).toBe(false);
    expect(fake.requests).toHaveLength(2);
  });

  it("finds the verdict of the newest older profile version when only the profile version changed, without a provider call", async () => {
    const { fake, cache } = setup([answer(10), answer(20)]);
    await explainFitCached(fake.provider, options, { ...cache, profileVersion: 1 });
    const second = await explainFitCached(fake.provider, options, { ...cache, profileVersion: 2 });
    const later = { ...cache, profileVersion: 3 };
    await expect(storedExplanation(later, options)).resolves.toBeUndefined();
    await expect(latestStoredExplanation(later, options)).resolves.toEqual({ explanation: second.explanation, profileVersion: 2 });
    expect(fake.requests).toHaveLength(2);
  });

  it("finds no earlier verdict for another posting text, variant or model", async () => {
    const { fake, cache } = setup();
    await explainFitCached(fake.provider, options, cache);
    const changedText = { ...options, posting: { ...options.posting, text: `${options.posting.text} More.` } };
    await expect(latestStoredExplanation(cache, changedText)).resolves.toBeUndefined();
    await expect(latestStoredExplanation(cache, { ...options, variant: { ...variant, id: "other" } })).resolves.toBeUndefined();
    await expect(latestStoredExplanation(cache, { ...options, model: "model-two" })).resolves.toBeUndefined();
  });

  it("does not use a verdict stored for an older prompt version", async () => {
    const { fake, cache } = setup();
    const key = explanationKeyFor(cache, options);
    await cache.store.put({ ...key, promptVersion: "explanation@0", explanation: explanation({ promptVersion: "explanation@0", model: "model-one" }) });
    const result = await explainFitCached(fake.provider, options, cache);
    expect(result.cached).toBe(false);
    expect(result.explanation.promptVersion).toBe(EXPLANATION_PROMPT_VERSION);
    expect(fake.requests).toHaveLength(1);
  });

  it("keeps the verdicts of two variants apart", async () => {
    const { fake, cache } = setup([answer(10), answer(90)]);
    const other = { ...options, variant: { ...variant, id: "platform" } };
    const first = await explainFitCached(fake.provider, options, cache);
    const second = await explainFitCached(fake.provider, other, cache);
    expect([first.explanation.score, second.explanation.score]).toEqual([10, 90]);
    expect((await explainFitCached(fake.provider, options, cache)).explanation.score).toBe(10);
    expect((await explainFitCached(fake.provider, other, cache)).explanation.score).toBe(90);
    expect(fake.requests).toHaveLength(2);
  });

  it("returns the verdict when the store cannot be written, and says so", async () => {
    const { fake } = setup();
    const broken: DocumentStore = { ...memoryDocumentStore(), put: () => Promise.reject(new Error("full")), update: () => Promise.reject(new Error("full")) };
    const result = await explainFitCached(fake.provider, options, { store: explanationStoreOn(broken), postingId: "p1", profileVersion: 1 });
    expect(result).toMatchObject({ cached: false, cacheFailed: true });
    expect(result.explanation.score).toBe(80);
  });

  it("asks the provider when the store cannot be read", async () => {
    const { fake } = setup();
    const broken: DocumentStore = { ...memoryDocumentStore(), get: () => Promise.reject(new Error("blocked")) };
    const result = await explainFitCached(fake.provider, options, { store: explanationStoreOn(broken), postingId: "p1", profileVersion: 1 });
    expect(result.cached).toBe(false);
    expect(fake.requests).toHaveLength(1);
  });

  it("stores a verdict whose texts are only whitespace, as the model wrote them", async () => {
    const odd = JSON.stringify({ ...JSON.parse(answer()), mustHavesMissing: [" "], impression: " " });
    const { fake, cache } = setup([odd]);
    const result = await explainFitCached(fake.provider, options, cache);
    expect(result.cacheFailed).toBeUndefined();
    await expect(storedExplanation(cache, options)).resolves.toMatchObject({ mustHavesMissing: [" "] });
  });

  it("stores nothing when the provider fails", async () => {
    const { fake, cache } = setup(["not json", "not json"]);
    await expect(explainFitCached(fake.provider, options, cache)).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    await expect(cache.store.dataset()).resolves.toMatchObject({ explanations: [] });
  });
});

describe("explainFitCached: telemetry", () => {
  it("reports a stored explanation as one cache hit with zero cost, and a first call as none", async () => {
    const fake = fakeAiProvider({ structured: [answer()] });
    const records: AiCallRecord[] = [];
    const cache: ExplanationCacheOptions = { store: explanationStoreOn(memoryDocumentStore()), postingId: "p1", profileVersion: 1, telemetry: { sink: { record: (call) => void records.push(call) }, provider: "provider-one" } };

    await explainFitCached(fake.provider, options, cache);
    expect(records).toEqual([]);
    await explainFitCached(fake.provider, options, cache);

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ provider: "provider-one", operation: "structured", model: "model-one", task: "explanation", promptVersion: EXPLANATION_PROMPT_VERSION, cacheHit: true, cost: { status: "estimated", usd: 0 }, latencyMs: 0 });
  });

  it("reports nothing without a sink", async () => {
    const fake = fakeAiProvider({ structured: [answer()] });
    const cache: ExplanationCacheOptions = { store: explanationStoreOn(memoryDocumentStore()), postingId: "p1", profileVersion: 1 };
    await explainFitCached(fake.provider, options, cache);
    await expect(explainFitCached(fake.provider, options, cache)).resolves.toMatchObject({ cached: true });
  });
});
