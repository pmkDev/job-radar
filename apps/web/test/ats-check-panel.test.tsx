// @vitest-environment happy-dom
import { cvVersionStoreOn, explanationStoreOn, fakeAiProvider, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type AiProvider, type CvVersionStore, type ProfileStore } from "@job-radar/core";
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
      { kind: "experience", lines: [{ text: "Led a team of engineers at Marblefield Example AG.", factIds: ["pos-lead"] }, { text: "Ran Kubernetes clusters.", factIds: ["pos-lead"] }] },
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
  cvVersionStore?: CvVersionStore;
  profileStore?: ProfileStore;
}

async function mount(options: Options = {}) {
  const { answers = [cvAnswer()], task, noProfile = false, messages = en } = options;
  const cvVersionStore = options.cvVersionStore ?? cvVersionStoreOn(memoryDocumentStore());
  const fake = fakeAiProvider({ structured: answers });
  const factory = vi.fn<AiProviderFactory>((): AiProvider => fake.provider);
  window.history.replaceState(null, "", "/");
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: PLACEHOLDER }),
    ...(task ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ "cv-generation": task }) } : {}),
  });
  const profileStore = options.profileStore ?? profileStoreOn(memoryDocumentStore());
  if (!noProfile && !options.profileStore) await profileStore.save(profile());
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} profileStore={profileStore} cvVersionStore={cvVersionStore} explanationStore={explanationStoreOn(memoryDocumentStore())} createAiProvider={factory} loadText={async () => POSTING_TEXT} plugins={[]} />, container);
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


const panel = (root: HTMLElement) => root.querySelector<HTMLElement>(".cv-result")!;
const settled = (root: HTMLElement) => vi.waitFor(() => expect(root.querySelectorAll("li.cv-line[data-status='pending']")).toHaveLength(0));
const editor = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-part=cv-editor]")!;
const openEditor = async (root: HTMLElement) => {
  act(() => root.querySelector<HTMLButtonElement>(".cv-edit-button")!.click());
  await vi.waitFor(() => expect(editor(root)).not.toBeNull());
  await settled(root);
};
const lineItems = (root: HTMLElement) => [...editor(root).querySelectorAll<HTMLElement>("li.cv-line")];
const type = async (input: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  input.value = value;
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const press = (root: HTMLElement, selector: string) => act(() => root.querySelector<HTMLButtonElement>(selector)!.click());
const lineTexts = (root: HTMLElement) => lineItems(root).map((item) => item.querySelector("textarea")!.value);

async function started() {
  const mounted = await mount();
  await openDetail(mounted.root);
  await ready(mounted.root);
  await generated(mounted.root);
  await settled(mounted.root);
  return mounted;
}


const explanationAnswer = (changes: object = {}) =>
  JSON.stringify({
    mustHavesMet: [{ requirement: "TypeScript", quote: "work with TypeScript", factId: "skill-ts" }],
    mustHavesMissing: ["Terraform"],
    niceToHavesMet: [],
    niceToHavesMissing: [],
    impression: "A close fit.",
    score: 80,
    ...changes,
  });

const editorOf = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-part=cv-editor]")!;
const checkButton = (root: HTMLElement) => editorOf(root).querySelector<HTMLButtonElement>("[data-action=ats-check]")!;
const atsPart = (root: HTMLElement, part: string) => editorOf(root).querySelector<HTMLElement>(`[data-part=${part}]`);
const runCheck = async (root: HTMLElement) => {
  act(() => checkButton(root).click());
  await vi.waitFor(() => expect(atsPart(root, "ats-result") ?? atsPart(root, "ats-problem")).not.toBeNull());
};
const rule = (root: HTMLElement, name: string) => editorOf(root).querySelector<HTMLElement>(`[data-rule=${name}]`)!;
const typeInto = async (input: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  input.value = value;
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

async function startedEditor(options: Options = {}) {
  const mounted = await mount(options);
  const { root } = mounted;
  await openDetail(root);
  await vi.waitFor(() => expect(button(root)?.disabled).toBe(false));
  return mounted;
}
const generate = async (root: HTMLElement) => {
  act(() => button(root)!.click());
  await vi.waitFor(() => expect(root.querySelector(".cv-result")).not.toBeNull());
  await vi.waitFor(() => expect(root.querySelectorAll("li.cv-line[data-status='pending']")).toHaveLength(0));
};
const explain = async (root: HTMLElement) => {
  act(() => root.querySelector<HTMLButtonElement>("button.explain-fit")!.click());
  await vi.waitFor(() => expect(root.querySelector(".explanation-result:not(.cv-result)")).not.toBeNull());
};
const openEdit = async (root: HTMLElement) => {
  act(() => root.querySelector<HTMLButtonElement>(".cv-edit-button")!.click());
  await vi.waitFor(() => expect(editorOf(root)).not.toBeNull());
  await vi.waitFor(() => expect(editorOf(root).querySelectorAll("li.cv-line[data-status='pending']")).toHaveLength(0));
};

describe("the ATS check panel in the CV editor", () => {
  it("shows every rule and the coverage with the missing must-have terms when the posting has an explanation", async () => {
    const { root, fake } = await startedEditor({ answers: [explanationAnswer(), cvAnswer()] });
    await explain(root);
    await generate(root);
    await openEdit(root);
    const requests = fake.requests.length;
    await runCheck(root);
    expect([...editorOf(root).querySelectorAll("[data-rule]")].map((item) => item.getAttribute("data-rule"))).toEqual(["single-column", "standard-headings", "extractable-text", "reading-order"]);
    for (const name of ["single-column", "standard-headings", "extractable-text", "reading-order"]) expect(rule(root, name).getAttribute("data-passed")).toBe("true");
    expect(atsPart(root, "ats-overall")?.textContent).toBe("All layout rules passed.");
    expect(atsPart(root, "ats-coverage")?.getAttribute("data-percent")).toBe("50");
    expect(atsPart(root, "ats-coverage")?.textContent).toContain("50%");
    expect(atsPart(root, "ats-coverage")?.textContent).toContain("1 of 2 terms");
    expect([...atsPart(root, "ats-missing")!.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Terraform"]);
    expect(atsPart(root, "ats-coverage-unavailable")).toBeNull();
    expect(fake.requests).toHaveLength(requests);
  });

  it("shows a failing rule with its reason and the full coverage when nothing is missing", async () => {
    const { root } = await startedEditor({ answers: [explanationAnswer({ mustHavesMissing: [] }), cvAnswer()] });
    await explain(root);
    await generate(root);
    await openEdit(root);
    const add = editorOf(root).querySelector<HTMLElement>("[data-part=add-line]")!;
    const select = add.querySelector<HTMLSelectElement>("select[data-field=fact]")!;
    select.value = "skill-ts";
    await act(async () => {
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await typeInto(add.querySelector<HTMLInputElement>("input[data-field=text]")!, "Builds   tools in TypeScript.");
    act(() => add.querySelector<HTMLButtonElement>("[data-action=add]")!.click());
    await vi.waitFor(() => expect(editorOf(root).querySelectorAll("li.cv-line")).toHaveLength(4));
    await vi.waitFor(() => expect(editorOf(root).querySelectorAll("li.cv-line[data-status='pending']")).toHaveLength(0));
    await runCheck(root);
    expect(rule(root, "single-column").getAttribute("data-passed")).toBe("false");
    expect(rule(root, "single-column").textContent).toContain("wide gap");
    expect(rule(root, "standard-headings").getAttribute("data-passed")).toBe("true");
    expect(atsPart(root, "ats-overall")?.textContent).toBe("Some layout rules failed.");
    expect(atsPart(root, "ats-coverage")?.getAttribute("data-percent")).toBe("100");
    expect(atsPart(root, "ats-missing")).toBeNull();
  });

  it("says why coverage is unavailable without an explanation and offers it; after it is made, a new check has coverage", async () => {
    const { root, fake } = await startedEditor({ answers: [cvAnswer(), explanationAnswer()] });
    await generate(root);
    await openEdit(root);
    await runCheck(root);
    expect(rule(root, "reading-order").getAttribute("data-passed")).toBe("true");
    expect(atsPart(root, "ats-coverage")).toBeNull();
    expect(atsPart(root, "ats-coverage-unavailable")?.textContent).toContain("has no explanation yet");
    expect(fake.requests).toHaveLength(1);

    act(() => editorOf(root).querySelector<HTMLButtonElement>("[data-action=ats-explain]")!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result:not(.cv-result)")).not.toBeNull());
    expect(fake.requests).toHaveLength(2);
    act(() => checkButton(root).click());
    await vi.waitFor(() => expect(atsPart(root, "ats-coverage")?.getAttribute("data-percent")).toBe("50"));
    expect(atsPart(root, "ats-coverage-unavailable")).toBeNull();
  });

  it("says when the explanation lists no must-have terms, without offering it again", async () => {
    const { root } = await startedEditor({ answers: [explanationAnswer({ mustHavesMet: [], mustHavesMissing: [] }), cvAnswer()] });
    await explain(root);
    await generate(root);
    await openEdit(root);
    await runCheck(root);
    expect(atsPart(root, "ats-coverage-unavailable")?.textContent).toContain("lists no must-have terms");
    expect(editorOf(root).querySelector("[data-action=ats-explain]")).toBeNull();
  });

  it("makes no network request and marks the result out of date after a change", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    try {
      const { root } = await startedEditor({ answers: [explanationAnswer(), cvAnswer()] });
      await explain(root);
      await generate(root);
      await openEdit(root);
      await runCheck(root);
      expect(fetched).not.toHaveBeenCalled();
      await typeInto(editorOf(root).querySelector<HTMLTextAreaElement>("li.cv-line textarea")!, "Team Lead with six years of TypeScript and Node.");
      await vi.waitFor(() => expect(atsPart(root, "ats-stale")).not.toBeNull());
      expect(atsPart(root, "ats-result")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the panel in German", async () => {
    const { root } = await startedEditor({ answers: [explanationAnswer(), cvAnswer()], messages: de });
    await vi.waitFor(() => expect(root.querySelector("button.explain-fit")).not.toBeNull());
    act(() => root.querySelector<HTMLButtonElement>("button.explain-fit")!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result:not(.cv-result)")).not.toBeNull());
    await generate(root);
    await openEdit(root);
    expect(editorOf(root).querySelector("[data-part=ats-check] h5")?.textContent).toBe("ATS-Check");
    await runCheck(root);
    expect(rule(root, "single-column").textContent).toContain("Eine Spalte");
    expect(atsPart(root, "ats-coverage")?.textContent).toContain("Abdeckung der Muss-Begriffe");
    expect(atsPart(root, "ats-coverage")?.textContent).toContain("1 von 2 Begriffen");
  });
});
