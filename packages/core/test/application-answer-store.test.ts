import { describe, expect, it } from "vitest";
import { applicationAnswerStoreOn, memoryDocumentStore, parseApplicationAnswerDataset, type ApplicationAnswer, type ApplicationAnswerStore } from "@job-radar/core";

/** Invented data only. */
const answer = (text = "I led a team of eight engineers.", changes: Partial<ApplicationAnswer> = {}): ApplicationAnswer => ({
  language: "en",
  sentences: [{ text, factIds: ["pos-lead"], factTexts: ["position Team Lead, Marblefield Example AG"], status: "unchecked", problems: [] }, { text: "Your fleet tools appeal to me.", factIds: [], factTexts: [], status: "unsupported", problems: ["fact-not-in-profile"] }],
  promptVersion: "application-answer@1",
  schemaVersion: 1,
  model: "claude-sonnet-5-5",
  usage: { inputTokens: 700, outputTokens: 90 },
  judge: { outcome: "skipped", reason: "off" },
  ...changes,
});
const input = (id: string, applicationId = "fakeboard:p1", changes = {}) => ({ id, applicationId, question: "Why do you want to work with us?", answer: answer(), savedAt: "2026-12-12T10:00:00.000Z", ...changes });
const fresh = (): ApplicationAnswerStore => applicationAnswerStoreOn(memoryDocumentStore());

describe("the application answer store", () => {
  it("lists the answers of one application and reads them back equal", async () => {
    const store = fresh();
    const first = await store.save(input("a1"));
    await store.save(input("a2", "fakeboard:p1", { question: "What is your notice period?", savedAt: "2026-12-12T11:00:00.000Z" }));
    await store.save(input("a3", "fakeboard:p2"));
    expect((await store.listFor("fakeboard:p1")).map(({ id }) => id)).toEqual(["a1", "a2"]);
    expect((await store.listFor("fakeboard:p2")).map(({ id }) => id)).toEqual(["a3"]);
    await expect(store.listFor("fakeboard:none")).resolves.toEqual([]);
    await expect(store.get("a1")).resolves.toEqual(first);
    expect(first).toMatchObject({ applicationId: "fakeboard:p1", question: "Why do you want to work with us?", versions: [{ savedAt: "2026-12-12T10:00:00.000Z", edited: false, answer: answer() }] });
    await expect(store.get("none")).resolves.toBeUndefined();
  });

  it("keeps earlier versions when an answer is edited", async () => {
    const store = fresh();
    await store.save(input("a1"));
    const edited = answer("I led eight engineers for three years.", { sentences: [{ text: "I led eight engineers for three years.", factIds: ["pos-lead"], factTexts: ["position Team Lead, Marblefield Example AG"], status: "supported", problems: [] }] });
    const result = await store.edit("a1", edited, "2026-12-12T12:00:00.000Z");
    expect(result?.versions.map(({ edited: flag, savedAt }) => ({ flag, savedAt }))).toEqual([{ flag: false, savedAt: "2026-12-12T10:00:00.000Z" }, { flag: true, savedAt: "2026-12-12T12:00:00.000Z" }]);
    expect(result?.versions[0]?.answer).toEqual(answer());
    expect(result?.versions[1]?.answer).toEqual(edited);
    await expect(store.get("a1")).resolves.toEqual(result);
    await expect(store.edit("none", edited, "2026-12-12T12:00:00.000Z")).resolves.toBeUndefined();
  });

  it("refuses an invalid edit, a repeated id and an invalid answer, and keeps what is stored", async () => {
    const store = fresh();
    const saved = await store.save(input("a1"));
    await expect(store.edit("a1", answer("Hi.", { sentences: [] }), "2026-12-12T12:00:00.000Z")).rejects.toMatchObject({ code: "INVALID_ANSWER" });
    await expect(store.edit("a1", answer(), "yesterday")).rejects.toMatchObject({ code: "INVALID_ANSWER" });
    await expect(store.save(input("a1", "fakeboard:p2"))).rejects.toMatchObject({ code: "INVALID_ANSWER" });
    await expect(store.save(input("a4", "fakeboard:p1", { question: "  " }))).rejects.toMatchObject({ code: "INVALID_ANSWER" });
    await expect(store.get("a1")).resolves.toEqual(saved);
    await expect(store.get("a4")).resolves.toBeUndefined();
  });

  it("removes an answer with its versions", async () => {
    const store = fresh();
    await store.save(input("a1"));
    await store.edit("a1", answer("Another."), "2026-12-12T12:00:00.000Z");
    await store.remove("a1");
    await expect(store.get("a1")).resolves.toBeUndefined();
    await expect(store.dataset()).resolves.toEqual({ schemaVersion: 1, answers: [] });
  });

  it("replaces the answers with a dataset, and leaves them alone when the dataset is invalid", async () => {
    const source = fresh();
    await source.save(input("a1"));
    await source.edit("a1", answer("Another."), "2026-12-12T12:00:00.000Z");
    const dataset = await source.dataset();

    const target = fresh();
    await target.save(input("stale"));
    await target.replaceDataset(dataset);
    await expect(target.dataset()).resolves.toEqual(dataset);

    const before = await target.dataset();
    const first = dataset.answers[0]!;
    for (const broken of [
      { ...dataset, schemaVersion: 2 },
      { ...dataset, answers: [first, first] },
      { ...dataset, answers: [{ ...first, versions: [] }] },
      { ...dataset, answers: [{ ...first, id: "b1", versions: [{ ...first.versions[0]!, edited: true }] }] },
      { ...dataset, answers: [{ ...first, id: "b2", question: "" }] },
      { ...dataset, answers: [{ ...first, id: "b3", versions: [{ ...first.versions[0]!, answer: { ...answer(), sentences: [{ text: "x", factIds: [], factTexts: [], status: "unsupported", problems: [] }] } }] }] },
    ]) {
      await expect(target.replaceDataset(broken as never)).rejects.toMatchObject({ code: "INVALID_ANSWER" });
      await expect(target.dataset()).resolves.toEqual(before);
    }
    expect(() => parseApplicationAnswerDataset({ schemaVersion: 1, answers: [], extra: 1 })).toThrow(/unknown field/);
  });

  it("reports a stored value it cannot read and leaves it untouched", async () => {
    const documents = memoryDocumentStore();
    await documents.put("a1", { schemaVersion: 1, id: "a1" });
    const store = applicationAnswerStoreOn(documents);
    await expect(store.get("a1")).rejects.toMatchObject({ code: "INVALID_ANSWER" });
    await expect(store.dataset()).rejects.toMatchObject({ code: "INVALID_ANSWER" });
    await expect(documents.get("a1")).resolves.toEqual({ schemaVersion: 1, id: "a1" });
  });
});
