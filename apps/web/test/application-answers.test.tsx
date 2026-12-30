// @vitest-environment happy-dom
import { applicationAnswerStoreOn, applicationFor, applicationStoreOn, fakeAiProvider, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type AiProvider, type ApplicationAnswerStore, type ApplicationStore, type ProfileStore } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiProviderFactory } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

const lead = jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH", locations: ["Berlin"], url: "https://fakeboard.invalid/b1" });
const view: RadarView = { rows: [lead], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }] };
const POSTING_TEXT = "You lead a team of engineers and work with TypeScript.";
const QUESTION = "Why do you want to work with us?";

const profile = () =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "answer-tests",
    profileVersion: 1,
    master: {
      positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
      skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }],
      languages: [],
      education: [],
      certifications: [],
      contact: [],
    },
    variants: [{ id: "lead", label: "Engineering lead", targetRole: "Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead", "skill-ts"] }],
  });

const draftAnswer = () =>
  JSON.stringify({
    sentences: [
      { text: "I have six years of TypeScript.", factIds: ["skill-ts"] },
      { text: "I ran Kubernetes clusters.", factIds: ["pos-lead"] },
      { text: "I won an award.", factIds: ["pos-made-up"] },
    ],
  });

const PLACEHOLDER = "placeholder-ai-key";
let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

interface Stores {
  answerStore: ApplicationAnswerStore;
  applicationStore: ApplicationStore;
  profileStore: ProfileStore;
}
interface Options {
  answers?: readonly string[];
  task?: object;
  applied?: boolean;
  messages?: Messages;
  /** Scripted embedding results; with them the embedding task is on (Ollama, so that its key is set up too). */
  embeddings?: readonly { vectors: number[][] }[];
  stores?: Stores;
}

async function mount(options: Options = {}) {
  const { answers = [draftAnswer()], task, applied = true, messages = en } = options;
  const stores: Stores = options.stores ?? { answerStore: applicationAnswerStoreOn(memoryDocumentStore()), applicationStore: applicationStoreOn(memoryDocumentStore()), profileStore: profileStoreOn(memoryDocumentStore()) };
  if (!options.stores) {
    await stores.profileStore.save(profile());
    if (applied) {
      const snapshot = { id: lead.id, sourceId: "fakeboard", source: "Fake Board", company: lead.company, title: lead.title, locations: ["Berlin"], workModel: "unknown" as const, remote: false };
      await stores.applicationStore.create(applicationFor({ snapshot, text: "Frozen text", appliedOn: "2026-12-01" }));
    }
  }
  const fake = fakeAiProvider({ structured: answers, ...(options.embeddings ? { embeddings: options.embeddings } : {}) });
  const factory = vi.fn<AiProviderFactory>((): AiProvider => fake.provider);
  window.history.replaceState(null, "", "/");
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: PLACEHOLDER, ...(options.embeddings ? { [AI_KEY_VARS.ollama]: PLACEHOLDER } : {}) }),
    ...(task || options.embeddings ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ ...(task ? { "cv-generation": task } : {}), ...(options.embeddings ? { embedding: { provider: "ollama", model: "fake-embed", enabled: true, costLimitUsd: 0 } } : {}) }) } : {}),
  });
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} {...stores} createAiProvider={factory} loadText={async () => POSTING_TEXT} plugins={[]} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return { root: container, fake, stores };
}

const openDetail = async (root: HTMLElement) => {
  act(() => root.querySelector<HTMLElement>("tbody tr")!.click());
  await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
};
const part = (root: HTMLElement) => root.querySelector<HTMLElement>(".answer-application")!;
const draftButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>("button.answer-draft-button");
const saveButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>("button.answer-save-button");
const type = async (field: HTMLTextAreaElement, value: string) => {
  field.value = value;
  await act(async () => void field.dispatchEvent(new Event("input", { bubbles: true })));
};
const paste = async (root: HTMLElement, question = QUESTION) => type(part(root).querySelector<HTMLTextAreaElement>(".answer-question textarea")!, question);
const drafted = async (root: HTMLElement) => {
  await paste(root);
  await vi.waitFor(() => expect(draftButton(root)?.disabled).toBe(false));
  act(() => draftButton(root)!.click());
  await vi.waitFor(() => expect(root.querySelector(".answer-draft")).not.toBeNull());
};
const sentences = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("li.answer-sentence")];
const click = async (element: Element | null | undefined) => act(async () => void (element as HTMLElement).click());

describe("answering an application question", () => {
  it("drafts an answer from a pasted question, with the facts and a mark on each sentence", async () => {
    const { root, fake } = await mount();
    await openDetail(root);
    await vi.waitFor(() => expect(part(root)).not.toBeNull());
    expect(draftButton(root)?.disabled).toBe(true);
    expect(fake.requests).toHaveLength(0);
    await drafted(root);

    expect(fake.requests).toHaveLength(1);
    const request = fake.requests[0] as { prompt: string };
    expect(request.prompt).toContain(QUESTION);
    const rows = sentences(root);
    expect(rows).toHaveLength(3);
    expect(rows[0]?.getAttribute("data-status")).toBe("supported");
    expect(rows[0]?.querySelector(".flag")?.textContent).toBe("Supported");
    expect(rows[0]?.querySelector("[data-fact-id=skill-ts]")?.textContent).toContain("TypeScript");
    expect(rows[1]?.getAttribute("data-status")).toBe("unsupported");
    expect(rows[1]?.textContent).toContain("names a skill that its facts do not name");
    expect(rows[2]?.querySelector(".flag.unsupported")?.textContent).toBe("Unsupported");
    expect(rows[2]?.textContent).toContain("pos-made-up (not in your profile)");
    expect(rows[0]?.querySelector("textarea")?.value).toBe("I have six years of TypeScript.");
  });

  it("shows the estimate before the call and drafts without asking within the limit", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 5 } });
    await openDetail(root);
    await vi.waitFor(() => expect(part(root)).not.toBeNull());
    await paste(root);
    await vi.waitFor(() => expect(part(root).querySelector("[data-part=answer-estimate]")?.textContent).toContain("within the limit"));
    expect(fake.requests).toHaveLength(0);
    await drafted(root);
    expect(root.querySelector(".answer-application .explanation-cost")).toBeNull();
    expect(fake.requests).toHaveLength(1);
  });

  it("honours the limit: declining sends nothing, confirming sends", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.0001 } });
    await openDetail(root);
    await vi.waitFor(() => expect(part(root)).not.toBeNull());
    await paste(root);
    await vi.waitFor(() => expect(part(root).querySelector("[data-part=answer-estimate]")?.textContent).toContain("above the limit"));
    await vi.waitFor(() => expect(draftButton(root)?.disabled).toBe(false));

    act(() => draftButton(root)!.click());
    await vi.waitFor(() => expect(part(root).querySelector(".explanation-cost")).not.toBeNull());
    expect(part(root).querySelector("[data-part=answer-limit]")?.textContent).toContain("Limit of this task");
    act(() => part(root).querySelector<HTMLButtonElement>("[data-choice=decline]")!.click());
    await vi.waitFor(() => expect(part(root).querySelector(".explanation-cost")).toBeNull());
    expect(fake.requests).toHaveLength(0);
    expect(root.querySelector(".answer-draft")).toBeNull();

    act(() => draftButton(root)!.click());
    await vi.waitFor(() => expect(part(root).querySelector(".explanation-cost")).not.toBeNull());
    act(() => part(root).querySelector<HTMLButtonElement>("[data-choice=confirm]")!.click());
    await vi.waitFor(() => expect(root.querySelector(".answer-draft")).not.toBeNull());
    expect(fake.requests).toHaveLength(1);
  });

  it("refuses to save while a sentence is unsupported and not confirmed, and says how many", async () => {
    const { root, stores } = await mount();
    await openDetail(root);
    await drafted(root);
    await vi.waitFor(() => expect(saveButton(root)?.disabled).toBe(false));
    await click(saveButton(root));
    expect(part(root).querySelector("[data-part=blocked]")?.textContent).toContain("2 sentences are still marked unsupported");
    expect(await stores.answerStore.listFor("fakeboard:b1")).toHaveLength(0);
  });

  it("saves a draft after the user keeps its unsupported sentences, and lists it with its application", async () => {
    const { root, stores } = await mount();
    await openDetail(root);
    await drafted(root);
    await vi.waitFor(() => expect(saveButton(root)?.disabled).toBe(false));
    for (const box of root.querySelectorAll<HTMLInputElement>("[data-part=confirm-sentence]")) await click(box);
    await click(saveButton(root));
    await vi.waitFor(() => expect(part(root).querySelector("[data-part=saved-new]")).not.toBeNull());

    const stored = await stores.answerStore.listFor("fakeboard:b1");
    expect(stored).toHaveLength(1);
    expect(stored[0]?.question).toBe(QUESTION);
    expect(stored[0]?.versions).toHaveLength(1);
    expect(stored[0]?.versions[0]?.edited).toBe(false);
    const list = part(root).querySelector("[data-part=saved-answers]")!;
    expect(list.textContent).toContain(QUESTION);
    expect(list.textContent).toContain("I ran Kubernetes clusters.");
    expect(list.querySelectorAll(".flag.unsupported")).toHaveLength(2);
  });

  it("edits a sentence, checks it again on save, removes another, and keeps the draft as the first version", async () => {
    const { root, stores } = await mount();
    await openDetail(root);
    await drafted(root);

    const rows = sentences(root);
    await type(rows[1]!.querySelector("textarea")!, "I worked with TypeScript for six years.");
    expect(sentences(root)[1]?.querySelector("[data-part=edited]")).not.toBeNull();
    await click(rows[2]!.querySelector("[data-part=remove-sentence]"));
    expect(sentences(root)).toHaveLength(2);

    await vi.waitFor(() => expect(saveButton(root)?.disabled).toBe(false));
    // The edited sentence names TypeScript, which its only fact (the position) does not: it is checked again and marked.
    await click(saveButton(root));
    await vi.waitFor(() => expect(part(root).querySelector("[data-part=blocked]")?.textContent).toContain("1 sentence is still marked unsupported"));
    expect(sentences(root)[1]?.getAttribute("data-status")).toBe("unsupported");

    await type(sentences(root)[1]!.querySelector("textarea")!, "I led a team of engineers.");
    await click(saveButton(root));
    await vi.waitFor(() => expect(part(root).querySelector("[data-part=saved-new]")).not.toBeNull());
    expect(sentences(root).map((row) => row.getAttribute("data-status"))).toEqual(["supported", "unchecked"]);

    const stored = (await stores.answerStore.listFor("fakeboard:b1"))[0]!;
    expect(stored.versions.map((version) => version.edited)).toEqual([false, true]);
    expect(stored.versions[0]?.answer.sentences).toHaveLength(3);
    expect(stored.versions[1]?.answer.sentences.map((sentence) => sentence.text)).toEqual(["I have six years of TypeScript.", "I led a team of engineers."]);
    expect(stored.versions[1]?.answer.sentences.map((sentence) => sentence.status)).toEqual(["supported", "unchecked"]);
    const list = part(root).querySelector("[data-part=saved-answers]")!;
    expect(list.querySelector(".answer-versions")?.textContent).toContain("I ran Kubernetes clusters.");
    expect(list.querySelectorAll("li.answer-saved")).toHaveLength(1);
  });

  it("shows a saved answer under its application after a reload, without a provider call", async () => {
    const first = await mount();
    await openDetail(first.root);
    await drafted(first.root);
    await vi.waitFor(() => expect(saveButton(first.root)?.disabled).toBe(false));
    for (const box of first.root.querySelectorAll<HTMLInputElement>("[data-part=confirm-sentence]")) await click(box);
    await click(saveButton(first.root));
    await vi.waitFor(() => expect(part(first.root).querySelector("[data-part=saved-new]")).not.toBeNull());

    const again = await mount({ stores: first.stores });
    await openDetail(again.root);
    await vi.waitFor(() => expect(part(again.root).querySelector("[data-part=saved-answers]")).not.toBeNull());
    expect(part(again.root).querySelector("[data-part=saved-answers]")?.textContent).toContain(QUESTION);
    expect(again.fake.requests).toHaveLength(0);

    // The saved question can be used again.
    await click(part(again.root).querySelector("[data-part=reuse]"));
    expect(part(again.root).querySelector<HTMLTextAreaElement>(".answer-question textarea")?.value).toBe(QUESTION);
  });

  it("cannot save without an application and says why", async () => {
    const { root, stores } = await mount({ applied: false });
    await openDetail(root);
    await vi.waitFor(() => expect(part(root).querySelector("[data-part=no-application]")).not.toBeNull());
    await drafted(root);
    for (const box of root.querySelectorAll<HTMLInputElement>("[data-part=confirm-sentence]")) await click(box);
    await click(saveButton(root));
    await vi.waitFor(() => expect(part(root).querySelector("[role=alert]")?.textContent).toContain("Mark this posting as applied"));
    expect(await stores.answerStore.listFor("fakeboard:b1")).toHaveLength(0);
  });

  it("is unavailable with a reason while the task is off", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: false, costLimitUsd: 0.25 } });
    await openDetail(root);
    await vi.waitFor(() => expect(part(root)).not.toBeNull());
    await paste(root);
    expect(draftButton(root)?.disabled).toBe(true);
    expect(part(root).querySelector("[data-part=unavailable]")?.textContent).toContain("switched off");
    expect(part(root).querySelector("[data-part=ai-source]")).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it("has its texts in German", async () => {
    const { root } = await mount({ messages: de });
    await openDetail(root);
    await vi.waitFor(() => expect(part(root)).not.toBeNull());
    expect(part(root).querySelector("h3")?.textContent).toBe(de.applicationAnswers.heading);
    await paste(root);
    await vi.waitFor(() => expect(draftButton(root)?.disabled).toBe(false));
    expect(draftButton(root)?.textContent).toBe("Antwort entwerfen");
  });
});

describe("the embedding stage in an application answer", () => {
  const outside = JSON.stringify({ sentences: [{ text: "I mentored junior engineers.", factIds: ["pos-lead"] }, { text: "I organised quarterly planning.", factIds: ["pos-lead"] }] });

  it("marks sentences outside the skill list similar or unsupported when the embedding task is on", async () => {
    const embeddings = [{ vectors: [[1, 0], [1, 0], [1, 0], [0, 1]] }];
    const { root } = await mount({ answers: [outside], embeddings });
    await openDetail(root);
    await drafted(root);
    expect(sentences(root).map((row) => row.getAttribute("data-status"))).toEqual(["similar", "unsupported"]);
    expect(sentences(root)[1]?.textContent).toContain("Unsupported");
  });

  it("leaves them unchecked without it", async () => {
    const { root } = await mount({ answers: [outside] });
    await openDetail(root);
    await drafted(root);
    expect(sentences(root).map((row) => row.getAttribute("data-status"))).toEqual(["unchecked", "unchecked"]);
  });

  it("checks an edited sentence by similarity on save, and marks a borderline one not fully checked", async () => {
    // The draft: both sentences similar. The recheck of the edited one: cosine 0.8, between the default thresholds 0.78 and 0.88.
    const embeddings = [{ vectors: [[1, 0], [1, 0], [1, 0], [1, 0]] }, { vectors: [[1, 0], [4, 3]] }];
    const { root } = await mount({ answers: [outside], embeddings });
    await openDetail(root);
    await drafted(root);
    await vi.waitFor(() => expect(saveButton(root)?.disabled).toBe(false));
    await type(sentences(root)[0]!.querySelector("textarea")!, "I coached junior engineers.");
    await click(saveButton(root));
    await vi.waitFor(() => expect(part(root).querySelector("[data-part=saved-new]")).not.toBeNull());
    const edited = sentences(root)[0];
    expect(edited?.getAttribute("data-status")).toBe("similar");
    expect(edited?.querySelector("[data-part=note]")?.textContent).toBe("not fully checked");
  });
});
