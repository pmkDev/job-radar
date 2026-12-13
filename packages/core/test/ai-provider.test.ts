import { describe, expect, it } from "vitest";
import { embed, fakeAiProvider, generateStructured, JobRadarError, searchWeb, type JsonSchema } from "@job-radar/core";
import { generateStructuredObserved, type StructuredAttempt } from "../src/ai-provider.js";

const PERSON: JsonSchema = {
  type: "object",
  required: ["name", "years"],
  additionalProperties: false,
  properties: { name: { type: "string" }, years: { type: "integer", minimum: 0 } },
};

const structured = { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false };

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return error instanceof JobRadarError ? error.code : String(error);
  }
  return undefined;
}

describe("capabilities", () => {
  it("fails with UNSUPPORTED_CAPABILITY without sending a request when the provider lacks the operation", async () => {
    const fake = fakeAiProvider({ capabilities: structured });
    expect(await codeOf(embed(fake.provider, { model: "m", texts: ["a"] }))).toBe("UNSUPPORTED_CAPABILITY");
    expect(await codeOf(searchWeb(fake.provider, { model: "m", query: "q" }))).toBe("UNSUPPORTED_CAPABILITY");
    expect(
      await codeOf(generateStructured(fake.provider, { model: "m", prompt: "p", schema: PERSON, document: { mediaType: "application/pdf", base64: "AAAA" } })),
    ).toBe("UNSUPPORTED_CAPABILITY");
    expect(
      await codeOf(generateStructured(fakeAiProvider({ capabilities: { ...structured, structuredOutput: false } }).provider, { model: "m", prompt: "p", schema: PERSON })),
    ).toBe("UNSUPPORTED_CAPABILITY");
    expect(fake.requests).toEqual([]);
  });

  it("rejects an embedding result that does not hold one vector per text", async () => {
    const fake = fakeAiProvider({ embeddings: [{ vectors: [[0.1]] }] });
    expect(await codeOf(embed(fake.provider, { model: "m", texts: ["x", "y"] }))).toBe("UNEXPECTED_RESPONSE");
  });

  it("answers embeddings and web search from the script when the provider declares them", async () => {
    const fake = fakeAiProvider({
      capabilities: { structuredOutput: false, pdfInput: false, embeddings: true, webSearch: true },
      embeddings: [{ vectors: [[0.1, 0.2], [0.3, 0.4]] }],
      searches: [{ text: "Answer", citations: [{ url: "https://example.test/a", title: "A" }] }],
    });
    expect(await embed(fake.provider, { model: "m", texts: ["x", "y"] })).toEqual({ vectors: [[0.1, 0.2], [0.3, 0.4]] });
    const empty = fakeAiProvider({
      capabilities: { structuredOutput: false, pdfInput: false, embeddings: true, webSearch: false },
      embeddings: [{ vectors: [[], []] }],
    });
    await expect(embed(empty.provider, { model: "m", texts: ["x", "y"] })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    expect((await searchWeb(fake.provider, { model: "m", query: "q" })).citations).toEqual([{ url: "https://example.test/a", title: "A" }]);
  });
});

const valid = JSON.stringify({ name: "Alex Example", years: 7 });

describe("generateStructured", () => {
  it("returns a valid first answer without a repair", async () => {
    const fake = fakeAiProvider({ structured: [valid] });
    const result = await generateStructured(fake.provider, { model: "m", prompt: "Extract the person", schema: PERSON });
    expect(result).toEqual({ value: { name: "Alex Example", years: 7 }, repaired: false });
    expect(fake.requests).toHaveLength(1);
  });

  it("repairs an answer that fails validation exactly once and names the problems", async () => {
    const fake = fakeAiProvider({ structured: [JSON.stringify({ name: "Alex Example", years: "seven" }), valid] });
    const result = await generateStructured(fake.provider, { model: "m", prompt: "Extract the person", schema: PERSON });
    expect(result).toEqual({ value: { name: "Alex Example", years: 7 }, repaired: true });
    expect(fake.requests).toHaveLength(2);
    const retry = fake.requests[1];
    expect(retry && "prompt" in retry ? retry.prompt : "").toContain("$.years: expected integer, got string");
  });

  it("treats the problems of an extra check like schema problems: one repair, then INVALID_MODEL_OUTPUT", async () => {
    const check = (value: unknown): string[] => ((value as { years: number }).years > 10 ? ["$.years: more than a career"] : []);
    const fake = fakeAiProvider({ structured: [JSON.stringify({ name: "Alex Example", years: 70 }), valid] });
    const result = await generateStructured(fake.provider, { model: "m", prompt: "Extract the person", schema: PERSON }, check);
    expect(result.repaired).toBe(true);
    const retry = fake.requests[1];
    expect(retry && "prompt" in retry ? retry.prompt : "").toContain("$.years: more than a career");

    const failing = fakeAiProvider({ structured: [JSON.stringify({ name: "A", years: 70 }), JSON.stringify({ name: "A", years: 80 })] });
    expect(await codeOf(generateStructured(failing.provider, { model: "m", prompt: "p", schema: PERSON }, check))).toBe("INVALID_MODEL_OUTPUT");
  });

  it("repairs an answer that is not JSON", async () => {
    const fake = fakeAiProvider({ structured: ["Sure! Here is the person.", valid] });
    const result = await generateStructured(fake.provider, { model: "m", prompt: "p", schema: PERSON });
    expect(result.repaired).toBe(true);
  });

  it("fails with INVALID_MODEL_OUTPUT after a second invalid answer and sends no third request", async () => {
    const fake = fakeAiProvider({ structured: ['{"name":"Alex Example"}', '{"name":"Alex Example","years":-1}', valid] });
    const error = await generateStructured(fake.provider, { model: "m", prompt: "p", schema: PERSON }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    expect(String(error)).toContain("$.years: below the minimum 0");
    expect(String(error)).not.toContain("Alex Example");
    expect(fake.requests).toHaveLength(2);
  });

  it("passes the document to a provider that takes PDFs", async () => {
    const fake = fakeAiProvider({ structured: [valid] });
    const document = { mediaType: "application/pdf", base64: "AAAA" } as const;
    await generateStructured(fake.provider, { model: "m", prompt: "p", schema: PERSON, document });
    expect(fake.requests[0]).toMatchObject({ document });
  });

  it.each([
    ["an extra property", { name: "A", years: 1, extra: true }],
    ["an extra property named like an inherited one", JSON.parse('{"name":"A","years":1,"toString":1}')],
    ["a missing property named like an inherited one", { name: "A", years: 1 }],
    ["a nested array item of the wrong type", { name: "A", years: 1, tags: [1] }],
    ["an unknown enum value", { name: "A", years: 1, level: "wizard" }],
  ])("rejects %s", async (_label, answer) => {
    const schema: JsonSchema = {
      ...PERSON,
      required: [...(PERSON.required ?? []), ...(_label.startsWith("a missing") ? ["constructor"] : [])],
      properties: {
        ...PERSON.properties,
        tags: { type: "array", items: { type: "string" } },
        level: { type: "string", enum: ["junior", "senior"] },
      },
    };
    const fake = fakeAiProvider({ structured: [JSON.stringify(answer), JSON.stringify(answer)] });
    expect(await codeOf(generateStructured(fake.provider, { model: "m", prompt: "p", schema }))).toBe("INVALID_MODEL_OUTPUT");
  });

  it("accepts nullable fields and optional arrays", async () => {
    const schema: JsonSchema = {
      type: "object",
      properties: { end: { type: ["string", "null"] }, skills: { type: "array", items: { type: "string" }, maxItems: 2 } },
    };
    const fake = fakeAiProvider({ structured: [JSON.stringify({ end: null, skills: ["a"] })] });
    expect((await generateStructured(fake.provider, { model: "m", prompt: "p", schema })).repaired).toBe(false);
  });
});

describe("generateStructuredObserved", () => {
  const usage = { inputTokens: 120, outputTokens: 9 };

  it("reports an answer whose extra check throws, with its usage, before the error goes on", async () => {
    const fake = fakeAiProvider({ structured: [{ text: valid, usage }] });
    const attempts: StructuredAttempt[] = [];
    const check = (): string[] => {
      throw new JobRadarError("INVALID_PROFILE", "The check itself failed");
    };

    await expect(generateStructuredObserved(fake.provider, { model: "m", prompt: "Extract", schema: PERSON }, (attempt) => attempts.push(attempt), check)).rejects.toMatchObject({
      code: "INVALID_PROFILE",
    });

    expect(attempts).toEqual([{ answer: { text: valid, usage }, valid: false }]);
    expect(fake.requests).toHaveLength(1);
  });

  it("reports the repair answer whose check throws as well, so both answers are counted", async () => {
    const fake = fakeAiProvider({ structured: [{ text: "not json", usage }, { text: valid, usage }] });
    const attempts: StructuredAttempt[] = [];
    let calls = 0;
    const check = (): string[] => {
      calls += 1;
      throw new JobRadarError("INVALID_PROFILE", "The check itself failed");
    };

    // The first answer is not JSON, so the check never runs for it; the repair answer reaches the check and it throws.
    await expect(generateStructuredObserved(fake.provider, { model: "m", prompt: "Extract", schema: PERSON }, (attempt) => attempts.push(attempt), check)).rejects.toMatchObject({
      code: "INVALID_PROFILE",
    });

    expect(calls).toBe(1);
    expect(attempts.map((attempt) => [attempt.valid, attempt.answer.usage])).toEqual([[false, usage], [false, usage]]);
  });
});

describe("pattern in the schema", () => {
  const MONTHLY: JsonSchema = {
    type: "object",
    required: ["start", "end"],
    additionalProperties: false,
    properties: {
      start: { type: "string", pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$" },
      end: { type: ["string", "null"], pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$" },
    },
  };

  it("accepts a string that matches and a null where the type allows it", async () => {
    const answer = JSON.stringify({ start: "2021-03", end: null });
    const result = await generateStructured(fakeAiProvider({ structured: [answer] }).provider, { model: "m", prompt: "p", schema: MONTHLY });
    expect(result).toEqual({ value: { start: "2021-03", end: null }, repaired: false });
  });

  it("repairs a string that does not match, naming the path but not the value", async () => {
    const bad = JSON.stringify({ start: "März 2021", end: "2022-13" });
    const fake = fakeAiProvider({ structured: [bad, JSON.stringify({ start: "2021-03", end: "2022-12" })] });
    const result = await generateStructured(fake.provider, { model: "m", prompt: "p", schema: MONTHLY });
    expect(result.repaired).toBe(true);
    const retry = fake.requests[1];
    const prompt = retry && "prompt" in retry ? retry.prompt : "";
    expect(prompt).toContain("$.start: does not match the pattern");
    expect(prompt).toContain("$.end: does not match the pattern");
    expect(prompt).not.toContain("März 2021");
    expect(prompt).not.toContain("2022-13");
  });

  it("matches anywhere unless the schema anchors the pattern", async () => {
    const loose: JsonSchema = { type: "string", pattern: "[0-9]{4}" };
    const fake = fakeAiProvider({ structured: ['"in 2021 or so"'] });
    expect((await generateStructured(fake.provider, { model: "m", prompt: "p", schema: loose })).value).toBe("in 2021 or so");
  });

  it("fails with INVALID_OPTION for a pattern that is not a regular expression, before it can cost a repair", async () => {
    const broken: JsonSchema = { type: "string", pattern: "([" };
    const fake = fakeAiProvider({ structured: ['"x"', '"x"'] });
    expect(await codeOf(generateStructured(fake.provider, { model: "m", prompt: "p", schema: broken }))).toBe("INVALID_OPTION");
    expect(fake.requests).toHaveLength(1);
  });
});
