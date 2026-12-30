// @vitest-environment happy-dom
import { cvVersionStoreOn, fakeAiProvider, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type AiProvider, type CvVersionStore, type ProfileStore } from "@job-radar/core";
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

const profile = () =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "tailor-tests",
    profileVersion: 1,
    master: {
      positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
      skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }],
      languages: [],
      education: [],
      certifications: [],
      contact: [{ id: "contact-mail", kind: "email", value: "someone@example.invalid" }],
    },
    variants: [{ id: "lead", label: "Engineering lead", targetRole: "Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead", "skill-ts"] }],
  });

const cvAnswer = (changes: object = {}) =>
  JSON.stringify({
    sections: [
      { kind: "summary", lines: [{ text: "Team Lead with six years of TypeScript.", factIds: ["pos-lead", "skill-ts"] }] },
      { kind: "experience", lines: [{ text: "Led a team of engineers at Marblefield Example AG.", factIds: ["pos-lead"] }, { text: "Ran Kubernetes clusters.", factIds: ["pos-lead"] }, { text: "Won an award.", factIds: ["pos-made-up"] }] },
    ],
    ...changes,
  });

const PLACEHOLDER = "placeholder-ai-key";
let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

interface Options {
  answers?: readonly string[];
  task?: object;
  noProfile?: boolean;
  messages?: Messages;
  /** Scripted embedding results; with them the embedding task is on (Ollama, so that its key is set up too). */
  embeddings?: readonly { vectors: number[][] }[];
  cvVersionStore?: CvVersionStore;
  profileStore?: ProfileStore;
}

async function mount(options: Options = {}) {
  const { answers = [cvAnswer()], task, noProfile = false, messages = en } = options;
  const cvVersionStore = options.cvVersionStore ?? cvVersionStoreOn(memoryDocumentStore());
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
  const profileStore = options.profileStore ?? profileStoreOn(memoryDocumentStore());
  if (!noProfile && !options.profileStore) await profileStore.save(profile());
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} profileStore={profileStore} cvVersionStore={cvVersionStore} createAiProvider={factory} loadText={async () => POSTING_TEXT} plugins={[]} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return { root: container, fake, factory, cvVersionStore, profileStore };
}

const openDetail = async (root: HTMLElement) => {
  act(() => root.querySelector<HTMLElement>("tbody tr")!.click());
  await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
};
const button = (root: HTMLElement) => root.querySelector<HTMLButtonElement>("button.tailor-cv-button");
const ready = (root: HTMLElement) => vi.waitFor(() => expect(button(root)?.disabled).toBe(false));
const generated = async (root: HTMLElement) => {
  act(() => button(root)!.click());
  await vi.waitFor(() => expect(root.querySelector(".cv-result")).not.toBeNull());
};

describe("tailoring a CV for a posting", () => {
  it("shows sections, lines, the facts of each line and the statuses, and saves a version", async () => {
    const { root, fake, cvVersionStore } = await mount();
    await openDetail(root);
    await ready(root);
    expect(fake.requests).toHaveLength(0);
    await generated(root);

    const panel = root.querySelector<HTMLElement>(".cv-result")!;
    expect([...panel.querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["Summary", "Experience"]);
    const lines = [...panel.querySelectorAll<HTMLElement>("li.cv-line")];
    expect(lines).toHaveLength(4);
    await vi.waitFor(() => expect(panel.querySelectorAll("li.cv-line[data-status='pending']")).toHaveLength(0));
    expect(lines[0]?.getAttribute("data-status")).toBe("supported");
    expect(lines[0]?.textContent).toContain("position Team Lead, Marblefield Example AG");
    expect(lines[0]?.querySelectorAll("[data-fact-id]")).toHaveLength(2);
    expect(lines[0]?.querySelector(".flag")?.textContent).toBe("Supported");
    expect(lines[2]?.getAttribute("data-status")).toBe("unsupported");
    expect(lines[2]?.textContent).toContain("Not in its facts");
    expect(lines[3]?.getAttribute("data-status")).toBe("unsupported");
    expect(lines[3]?.querySelector(".flag.unsupported")?.textContent).toBe("Unsupported");
    expect(lines[3]?.textContent).toContain("pos-made-up (not in your profile)");
    expect(panel.querySelector("[data-part=attention]")?.textContent).toContain("2 lines are marked unsupported");
    expect(panel.textContent).toContain("someone@example.invalid");
    expect(panel.querySelector("[data-part=saved-new]")).not.toBeNull();

    const saved = await cvVersionStore.forPosting("fakeboard:b1");
    expect(saved).toHaveLength(1);
    expect(saved[0]?.variantId).toBe("lead");
    expect(fake.requests).toHaveLength(1);
    const request = fake.requests[0] as { prompt: string };
    expect(request.prompt).toContain("[pos-lead] position Team Lead");
    expect(request.prompt).not.toContain("someone@example.invalid");
  });

  it("shows an unconfirmed line as such", async () => {
    const answers = [cvAnswer({ sections: [{ kind: "summary", lines: [{ text: "Dependable colleague.", factIds: ["pos-lead"] }] }] })];
    const { root } = await mount({ answers });
    await openDetail(root);
    await ready(root);
    await generated(root);
    await vi.waitFor(() => expect(root.querySelector("li.cv-line[data-status='unchecked']")).not.toBeNull());
    expect(root.querySelector("li.cv-line .flag.unchecked")?.textContent).toBe("Not confirmed");
  });

  it("shows the estimate before the call and makes it without asking within the limit", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 5 } });
    await openDetail(root);
    await ready(root);
    expect(root.querySelector(".tailor-cv [data-part=cv-estimate]")?.textContent).toContain("within the limit");
    expect(root.querySelector(".tailor-cv [data-part=ai-source]")?.textContent).toContain("Anthropic");
    await generated(root);
    expect(root.querySelector(".explanation-cost")).toBeNull();
    expect(fake.requests).toHaveLength(1);
  });

  it("asks above the limit, sends nothing when declined, and sends after confirming", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.0001 } });
    await openDetail(root);
    await ready(root);
    expect(root.querySelector(".tailor-cv [data-part=cv-estimate]")?.textContent).toContain("above the limit");

    act(() => button(root)!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).not.toBeNull());
    expect(root.querySelector(".explanation-cost [data-part=cv-limit]")?.textContent).toContain("Limit of this task");
    act(() => root.querySelector<HTMLButtonElement>("[data-choice=decline]")!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).toBeNull());
    expect(fake.requests).toHaveLength(0);
    expect(root.querySelector(".cv-result")).toBeNull();

    act(() => button(root)!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).not.toBeNull());
    act(() => root.querySelector<HTMLButtonElement>("[data-choice=confirm]")!.click());
    await vi.waitFor(() => expect(root.querySelector(".cv-result")).not.toBeNull());
    expect(fake.requests).toHaveLength(1);
  });

  it("is unavailable with a reason while the task is off, and sends nothing", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: false, costLimitUsd: 0.25 } });
    await openDetail(root);
    await vi.waitFor(() => expect(root.querySelector(".tailor-cv")).not.toBeNull());
    expect(button(root)?.disabled).toBe(true);
    expect(root.querySelector(".tailor-cv [data-part=unavailable]")?.textContent).toContain("The CV generation task is switched off");
    expect(root.querySelector(".tailor-cv [data-part=ai-source]")).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it("is unavailable with a reason while no profile exists", async () => {
    const { root } = await mount({ noProfile: true });
    await openDetail(root);
    expect(button(root)).toBeNull();
    expect(root.querySelector(".tailor-cv [data-part=unavailable]")?.textContent).toContain("Save a profile");
  });

  it("shows the saved version again on reopening, without a provider call", async () => {
    const first = await mount();
    await openDetail(first.root);
    await ready(first.root);
    await generated(first.root);
    await vi.waitFor(() => expect(first.root.querySelector("[data-part=saved-new]")).not.toBeNull());

    const again = await mount({ cvVersionStore: first.cvVersionStore, profileStore: first.profileStore });
    await openDetail(again.root);
    await vi.waitFor(() => expect(again.root.querySelector(".cv-result [data-part=stored]")).not.toBeNull());
    expect(again.root.querySelectorAll("li.cv-line")).toHaveLength(4);
    expect(again.root.querySelector("button.tailor-cv-button")?.textContent).toBe("Tailor again");
    expect(again.fake.requests).toHaveLength(0);
    expect(again.factory).not.toHaveBeenCalled();
  });

  it("shows German texts and the CV's own headings", async () => {
    const { root } = await mount({ messages: de, answers: [cvAnswer()] });
    await openDetail(root);
    await ready(root);
    expect(button(root)?.textContent).toBe("Lebenslauf anpassen");
    await generated(root);
    expect(root.querySelector(".cv-result h3")?.textContent).toBe("Lebenslauf für Engineering lead");
    await vi.waitFor(() => expect(root.querySelector(".flag.unsupported")?.textContent).toBe("Nicht belegt"));
  });

  it("shows a typed failure when the answer stays invalid", async () => {
    const { root, fake } = await mount({ answers: ["not json", "not json"] });
    await openDetail(root);
    await ready(root);
    act(() => button(root)!.click());
    await vi.waitFor(() => expect(root.querySelector(".tailor-cv .problem")?.textContent).toContain("The CV could not be written"));
    expect(root.querySelector(".cv-result")).toBeNull();
    expect(fake.requests).toHaveLength(2);
  });
});

describe("the embedding stage in a tailored CV", () => {
  /** Two lines outside the skill list: the first has the same vector as its fact (cosine 1), the second one orthogonal to it (cosine 0). */
  const outside = JSON.stringify({ sections: [{ kind: "experience", lines: [{ text: "Mentored junior engineers.", factIds: ["pos-lead"] }, { text: "Organised quarterly planning.", factIds: ["pos-lead"] }] }] });
  const scripted = Array.from({ length: 6 }, () => ({ vectors: [[1, 0], [1, 0], [1, 0], [0, 1]] }));

  it("leaves a term outside the skill list unchecked without the embedding task", async () => {
    const { root } = await mount({ answers: [outside] });
    await openDetail(root);
    await ready(root);
    await generated(root);
    await vi.waitFor(() => expect(root.querySelectorAll("li.cv-line[data-status='pending']")).toHaveLength(0));
    expect([...root.querySelectorAll("li.cv-line")].map((line) => line.getAttribute("data-status"))).toEqual(["unchecked", "unchecked"]);
  });

  it("marks such lines similar or unsupported with the embedding task on, and plans no judge call while the judge is off", async () => {
    const { root, fake } = await mount({ answers: [outside], embeddings: scripted });
    await openDetail(root);
    await ready(root);
    await generated(root);
    await vi.waitFor(() => expect([...root.querySelectorAll("li.cv-line")].map((line) => line.getAttribute("data-status"))).toEqual(["similar", "unsupported"]));
    expect(root.querySelector("li.cv-line[data-status=unsupported]")?.textContent).toContain("little in common with its facts");
    expect(fake.requests.filter((request) => "prompt" in request)).toHaveLength(1);
    expect(root.querySelector("[data-part=judge-estimate]")).toBeNull();
  });
});
