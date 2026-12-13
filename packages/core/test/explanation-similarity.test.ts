import { describe, expect, it } from "vitest";
import { DEFAULT_SIMILARITY_THRESHOLDS, explainFit, fakeAiProvider, similarityVerdict, type Embedder, type ProfileMaster, type ProfileVariant } from "@job-radar/core";

/** Invented data only. */
const master: ProfileMaster = {
  positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
  skills: [{ id: "skill-ts", name: "TypeScript", years: 6, lastUsedYear: 2026 }],
  languages: [],
  education: [],
  certifications: [],
  contact: [],
};
const variant: ProfileVariant = { id: "lead", label: "Lead", targetRole: "Engineering Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead", "skill-ts"] };
const posting = { title: "Fleet Tools Lead", company: "Brightloom Example GmbH", text: "You plan the roadmap. You mentor juniors. You run Docker containers. You know K8s." };
const options = { model: "claude-sonnet-5-5", variant, master, posting, uiLanguage: "en" };
const thresholds = { version: 7, upper: 0.5, lower: 0.25 };

const statement = (requirement: string, quote: string, factId = "pos-lead") => ({ requirement, quote, factId });
const verdictOf = (mustHavesMet: object[], niceToHavesMet: object[] = []) => JSON.stringify({ mustHavesMet, mustHavesMissing: [], niceToHavesMet, niceToHavesMissing: [], impression: "Fine.", score: 70 });

/** An embedder with fixed 2-d vectors per text; records what it was asked. */
function fixedEmbedder(vectors: Record<string, number[]>): Embedder & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    model: "fixed",
    calls,
    async embed(texts) {
      calls.push([...texts]);
      return texts.map((text) => vectors[text] ?? [0, 1]);
    },
  };
}

/** A vector at the given cosine similarity to [1, 0]. */
const at = (similarity: number): number[] => [similarity, Math.sqrt(1 - similarity * similarity)];

describe("similarityVerdict", () => {
  it.each([
    [0.9, "similar"],
    [0.5, "similar"],
    [0.4999, "borderline"],
    [0.25, "borderline"],
    [0.2499, "unsupported"],
    [-1, "unsupported"],
  ])("puts a similarity of %s at %s with thresholds 0.5 and 0.25", (similarity, expected) => {
    expect(similarityVerdict(similarity, thresholds)).toBe(expected);
  });

  it("ships versioned provisional defaults with the lower threshold below the upper one", () => {
    expect(DEFAULT_SIMILARITY_THRESHOLDS.version).toBeGreaterThanOrEqual(1);
    expect(DEFAULT_SIMILARITY_THRESHOLDS.lower).toBeLessThan(DEFAULT_SIMILARITY_THRESHOLDS.upper);
  });
});

describe("explainFit with the embedding stage", () => {
  it("sorts statements the list could not decide into similar, unsupported and borderline", async () => {
    const embedder = fixedEmbedder({
      "Roadmap planning": [1, 0], "You plan the roadmap": at(0.9),
      "Mentoring": [1, 0], "You mentor juniors": at(0.4),
      "Orchestration": [1, 0], "You run Docker containers": at(0.1),
    });
    const { provider } = fakeAiProvider({ structured: [verdictOf([statement("Roadmap planning", "You plan the roadmap"), statement("Mentoring", "You mentor juniors"), statement("Orchestration", "You run Docker containers")])] });

    const explanation = await explainFit(provider, { ...options, similarity: { embedder, thresholds } });

    expect(explanation.mustHavesMet.map(({ status }) => status)).toEqual(["similar", "similar", "unsupported"]);
    expect(explanation.mustHavesMet.map(({ note }) => note)).toEqual([undefined, "not-fully-checked", undefined]);
    expect(explanation.mustHavesMet[0]?.problems).toEqual([]);
    expect(explanation.mustHavesMet[2]?.problems).toEqual(["quote-not-similar"]);
    expect(embedder.calls).toHaveLength(1);
  });

  it("decides a value exactly on a threshold as the thresholds say: upper is similar, lower is borderline", async () => {
    // 4/5 and 3/5 are what the vectors give exactly.
    const embedder = fixedEmbedder({ "A": [1, 0], "You plan the roadmap": [4, 3], "B": [1, 0], "You mentor juniors": [3, 4] });
    const { provider } = fakeAiProvider({ structured: [verdictOf([statement("A", "You plan the roadmap"), statement("B", "You mentor juniors")])] });
    const explanation = await explainFit(provider, { ...options, similarity: { embedder, thresholds: { version: 1, upper: 0.8, lower: 0.6 } } });
    expect(explanation.mustHavesMet.map(({ status }) => status)).toEqual(["similar", "similar"]);
    expect(explanation.mustHavesMet.map(({ note }) => note)).toEqual([undefined, "not-fully-checked"]);
  });

  it("makes no embedding call for statements an earlier stage decided", async () => {
    const embedder = fixedEmbedder({});
    const { provider } = fakeAiProvider({
      structured: [verdictOf([statement("Kubernetes", "You know K8s"), statement("Leadership", "not in the posting at all"), statement("TypeScript", "You know K8s", "skill-invented")])],
    });
    const explanation = await explainFit(provider, { ...options, similarity: { embedder } });
    expect(explanation.mustHavesMet.map(({ status }) => status)).toEqual(["supported", "unsupported", "unsupported"]);
    expect(embedder.calls).toHaveLength(0);
  });

  it("embeds only the undecided statements, in one call, across must-haves and nice-to-haves", async () => {
    const embedder = fixedEmbedder({ "Roadmap planning": [1, 0], "You plan the roadmap": at(0.9) });
    const { provider } = fakeAiProvider({ structured: [verdictOf([statement("Kubernetes", "You know K8s")], [statement("Roadmap planning", "You plan the roadmap")])] });
    const explanation = await explainFit(provider, { ...options, similarity: { embedder, thresholds } });
    expect(embedder.calls).toEqual([["Roadmap planning", "You plan the roadmap"]]);
    expect(explanation.mustHavesMet[0]?.status).toBe("supported");
    expect(explanation.niceToHavesMet[0]?.status).toBe("similar");
  });

  it("keeps the verdict, with the statements unchecked, when the embedder fails", async () => {
    const embedder: Embedder = { model: "broken", embed: async () => Promise.reject(new Error("offline")) };
    const { provider } = fakeAiProvider({ structured: [verdictOf([statement("Roadmap planning", "You plan the roadmap")])] });
    const explanation = await explainFit(provider, { ...options, similarity: { embedder } });
    expect(explanation.mustHavesMet[0]?.status).toBe("unchecked");
    expect(explanation.score).toBe(70);
  });

  it("rejects thresholds that are out of order before any request", async () => {
    const { provider, requests } = fakeAiProvider({ structured: [verdictOf([])] });
    await expect(explainFit(provider, { ...options, similarity: { embedder: fixedEmbedder({}), thresholds: { version: 1, upper: 0.2, lower: 0.6 } } })).rejects.toMatchObject({ code: "INVALID_OPTION" });
    expect(requests).toHaveLength(0);
  });

  it("makes no embedding call and leaves statements unchecked without an embedder", async () => {
    const { provider } = fakeAiProvider({ structured: [verdictOf([statement("Roadmap planning", "You plan the roadmap")])] });
    expect((await explainFit(provider, options)).mustHavesMet[0]?.status).toBe("unchecked");
  });
});
