import { describe, expect, it } from "vitest";
import { checkCvEvidence, fakeAiProvider, generateCv, type Embedder, type ProfileMaster, type ProfileVariant } from "@job-radar/core";

/** Invented data only. */
const master: ProfileMaster = {
  positions: [{ id: "pos-ops", title: "Platform Engineer", company: "Marblefield Example AG", start: "2021-03", summary: "Ran Kubernetes clusters for internal teams.", achievements: ["Cut deploy time in half"] }],
  skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }],
  languages: [],
  education: [],
  certifications: [],
  contact: [{ id: "contact-mail", kind: "email", value: "someone@example.invalid" }],
};
const variant: ProfileVariant = { id: "ops", label: "Ops", targetRole: "Platform Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-ops", "skill-ts"] };
const posting = { title: "Platform Lead", company: "Brightloom Example GmbH", text: "We need a lead who knows K8s and TypeScript. You will be part of our group and you have worked with clusters before. This is what we offer to you and our customers." };
const scripted = (lines: Record<string, { text: string; factIds: string[] }[]>) => JSON.stringify({ sections: Object.entries(lines).map(([kind, l]) => ({ kind, lines: l })) });
const goodCv = {
  summary: [{ text: "Platform engineer with six years of TypeScript.", factIds: ["skill-ts"] }],
  experience: [{ text: "Operated K8s clusters for internal teams.", factIds: ["pos-ops"] }],
  skills: [{ text: "TypeScript", factIds: ["skill-ts"] }],
};
const cvFrom = async (lines: Record<string, { text: string; factIds: string[] }[]>) => {
  const { provider } = fakeAiProvider({ structured: [scripted(lines)] });
  return generateCv(provider, { model: "claude-sonnet-5-5", variant, master, posting });
};

describe("checkCvEvidence", () => {
  it("marks a line without fact ids and a line with an unknown fact id as unsupported", async () => {
    const cv = await cvFrom(goodCv);
    const edited = { ...cv, sections: [{ kind: "summary" as const, lines: [{ text: "Great leader.", factIds: [] }] }, { kind: "experience" as const, lines: [{ text: "Ran a team.", factIds: ["pos-none"] }] }] };
    const checked = await checkCvEvidence(edited, master);
    expect(checked.sections.flatMap((s) => s.lines.map((l) => [l.status, l.problems]))).toEqual([["unsupported", ["fact-not-in-profile"]], ["unsupported", ["fact-not-in-profile"]]]);
    expect(checked.needsAttention.map((a) => [a.section, a.line])).toEqual([["summary", 0], ["experience", 0]]);
  });

  it("accepts a posting term that the facts back through the synonym list", async () => {
    const checked = await checkCvEvidence(await cvFrom(goodCv), master);
    expect(checked.sections[1]?.lines[0]).toMatchObject({ status: "supported", problems: [], unsupportedTerms: [] });
    expect(checked.needsAttention).toEqual([]);
  });

  it("marks a line with a posting term the facts do not back and names the term", async () => {
    const checked = await checkCvEvidence(await cvFrom({ ...goodCv, experience: [{ text: "Ran Azure workloads for internal teams.", factIds: ["pos-ops"] }] }), master);
    expect(checked.needsAttention).toHaveLength(1);
    expect(checked.needsAttention[0]).toMatchObject({ section: "experience", line: 0, problems: ["quote-not-supporting"], unsupportedTerms: ["microsoft-azure"] });
  });

  it("yields exactly one marked line for one invented claim in an otherwise good CV", async () => {
    const checked = await checkCvEvidence(await cvFrom({ ...goodCv, skills: [{ text: "TypeScript", factIds: ["skill-ts"] }, { text: "Kubernetes", factIds: ["skill-ts"] }] }), master);
    expect(checked.needsAttention).toHaveLength(1);
    expect(checked.needsAttention[0]?.text).toBe("Kubernetes");
    expect(checked.sections.flatMap((s) => s.lines).filter((l) => l.status === "unsupported")).toHaveLength(1);
  });

  it("gives the same result when a checked CV is checked again, and does not change its input", async () => {
    const cv = await cvFrom({ ...goodCv, skills: [{ text: "Kubernetes", factIds: ["skill-ts"] }] });
    const before = JSON.stringify(cv);
    const once = await checkCvEvidence(cv, master);
    const twice = await checkCvEvidence(once, master);
    expect(twice).toEqual(once);
    expect(JSON.stringify(cv)).toBe(before);
    expect(once.contact).toEqual(cv.contact);
  });

  it("re-checks an edited line", async () => {
    const once = await checkCvEvidence(await cvFrom({ ...goodCv, skills: [{ text: "Kubernetes", factIds: ["skill-ts"] }] }), master);
    const edited = { ...once, sections: once.sections.map((s) => (s.kind === "skills" ? { ...s, lines: [{ text: "TypeScript", factIds: ["skill-ts"] }] } : s)) };
    expect((await checkCvEvidence(edited, master)).needsAttention).toEqual([]);
  });

  it("sends lines the list cannot decide to the embedder, and leaves them unchecked without one", async () => {
    const cv = await cvFrom({ summary: [{ text: "Reduced release friction.", factIds: ["pos-ops"] }] });
    expect((await checkCvEvidence(cv, master)).sections[0]?.lines[0]?.status).toBe("unchecked");
    const far: Embedder = { model: "far-test", embed: async (texts) => texts.map((_t, i) => (i % 2 === 0 ? [1, 0] : [0, 1])) };
    const checked = await checkCvEvidence(cv, master, { similarity: { embedder: far } });
    expect(checked.sections[0]?.lines[0]).toMatchObject({ status: "unsupported", problems: ["quote-not-similar"] });
    expect(checked.needsAttention).toHaveLength(1);
  });
});
