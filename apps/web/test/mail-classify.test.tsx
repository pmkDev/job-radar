// @vitest-environment happy-dom
import { applicationStoreOn, fakeAiProvider, memoryDocumentStore, type AiProvider, type StructuredRequest } from "@job-radar/core";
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

const view: RadarView = { rows: [jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead" })], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }] };

/** An invented mail: placeholder people, a reserved example domain and numbers that belong to no one. */
const MAIL = `Hello Jordan,

thank you for your application as Fleet Tools Lead (ref. 2026-0042). We would like to invite you to an interview next week.
Call me on +49 30 1234567 or write to erika.example@example.com.

Best regards
Erika Example
Example GmbH
Musterstraße 12, 10115 Berlin`;

const PLACEHOLDER = "placeholder-ai-key";
const answer = (changes: object = {}) => JSON.stringify({ class: "invitation", company: "Brightloom Example GmbH", role: "Fleet Tools Lead", confidence: 0.92, ...changes });
const OLLAMA_TASK = { provider: "ollama", model: "qwen3:14b", enabled: true, costLimitUsd: 0.1 };

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

interface Options {
  answers?: readonly string[];
  task?: object;
  withKey?: boolean;
  withOllama?: boolean;
  messages?: Messages;
}

async function openLog(options: Options = {}) {
  const { answers = [answer()], task, withKey = true, withOllama = false, messages = en } = options;
  const fake = fakeAiProvider({ structured: answers });
  const factory = vi.fn<AiProviderFactory>((): AiProvider => fake.provider);
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, markView: "all", filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    ...(withKey || withOllama ? { [KEYS_STORAGE_KEY]: JSON.stringify({ ...(withKey ? { [AI_KEY_VARS.anthropic]: PLACEHOLDER } : {}), ...(withOllama ? { [AI_KEY_VARS.ollama]: PLACEHOLDER } : {}) }) } : {}),
    ...(task ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ "mail-classification": task }) } : {}),
  });
  const applicationStore = applicationStoreOn(memoryDocumentStore());
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} applicationStore={applicationStore} createAiProvider={factory} plugins={[]} now={() => Date.UTC(2026, 11, 20, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  await act(() => container?.querySelector<HTMLButtonElement>('button[data-nav="applications"]')?.click());
  await vi.waitFor(() => expect(container?.querySelector(".application-log")).not.toBeNull());
  return { root: container, fake, factory, applicationStore };
}

const field = (root: HTMLElement) => root.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
const button = (root: HTMLElement, name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent?.trim() === name);
const part = (root: HTMLElement, name: string) => root.querySelector<HTMLElement>(`[data-part="${name}"]`);
const type = (target: HTMLTextAreaElement | null | undefined, value: string) =>
  act(() => {
    if (!target) throw new Error("No such field");
    target.value = value;
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });

async function preview(root: HTMLElement, mail = MAIL, messages = en): Promise<void> {
  await act(() => button(root, messages.mailPaste.open)?.click());
  type(field(root), mail);
  await act(() => button(root, messages.mailPaste.redact)?.click());
}

async function classify(root: HTMLElement, messages = en): Promise<void> {
  await act(() => button(root, messages.mailPaste.classify.button)?.click());
}

const sentTo = (fake: { requests: readonly unknown[] }) => (fake.requests as StructuredRequest[]).map((request) => `${request.cachePrefix ?? ""}\n${request.prompt}`).join("\n");

describe("classifying a pasted mail", () => {
  it("shows the scripted class, company, role and confidence and saves nothing", async () => {
    const { root, fake, applicationStore } = await openLog();
    await preview(root);
    expect(fake.requests).toHaveLength(0);
    await classify(root);
    await vi.waitFor(() => expect(part(root, "classification")).not.toBeNull());
    expect(part(root, "class")?.textContent).toBe("Invitation");
    expect(part(root, "company")?.textContent).toBe("Brightloom Example GmbH");
    expect(part(root, "role")?.textContent).toBe("Fleet Tools Lead");
    expect(part(root, "confidence")?.textContent).toBe("92 %");
    expect(part(root, "classification")?.textContent).toContain("Nothing is saved yet");
    expect(fake.requests).toHaveLength(1);
    expect((await applicationStore.list())).toHaveLength(0);
    expect(root.querySelector("tr[data-application]")).toBeNull();
  });

  it("shows an unknown company or role as unknown", async () => {
    const { root } = await openLog({ answers: [answer({ class: "acknowledgement", company: null, role: "" })] });
    await preview(root);
    await classify(root);
    await vi.waitFor(() => expect(part(root, "classification")).not.toBeNull());
    expect(part(root, "class")?.textContent).toBe("Acknowledgement");
    expect(part(root, "company")?.textContent).toBe("unknown");
    expect(part(root, "role")?.textContent).toBe("unknown");
  });

  it("sends the redacted text only: no address, phone number, signature or street reaches the provider", async () => {
    const { root, fake } = await openLog();
    await preview(root);
    await classify(root);
    await vi.waitFor(() => expect(part(root, "classification")).not.toBeNull());
    const sent = sentTo(fake);
    for (const secret of ["erika.example@example.com", "1234567", "Musterstraße", "10115", "Erika Example"]) expect(sent).not.toContain(secret);
    expect(sent).toContain(field(root)?.value ?? "missing");
  });

  it("sends what the user edited, and redacts again what an edit put back before sending anything", async () => {
    const { root, fake } = await openLog();
    await preview(root);
    type(field(root), (field(root)?.value ?? "").replace("Hello Jordan,", "Hello Jordan, please call back on 030 7654321."));
    await classify(root);
    expect(fake.requests).toHaveLength(0);
    expect(part(root, "classify-notice")?.textContent).toContain("More was removed");
    expect(field(root)?.value).toContain("please call back on [phone]");
    expect(field(root)?.value).not.toContain("7654321");
    await classify(root);
    await vi.waitFor(() => expect(part(root, "classification")).not.toBeNull());
    expect(fake.requests).toHaveLength(1);
    expect(sentTo(fake)).not.toContain("7654321");
  });

  it("ends in a readable message after one repair retry when the answer does not follow the schema", async () => {
    const { root, fake } = await openLog({ answers: [answer({ class: "maybe" }), "not json, erika.example@example.com"] });
    await preview(root);
    await classify(root);
    await vi.waitFor(() => expect(part(root, "classify-notice")).not.toBeNull());
    expect(fake.requests).toHaveLength(2);
    expect(part(root, "classify-notice")?.textContent).toContain("could not be used, even after one more try");
    expect(part(root, "classification")).toBeNull();
    expect(root.textContent).not.toContain("erika.example@example.com");
  });

  it("uses the repaired answer when the second try is valid", async () => {
    const { root, fake } = await openLog({ answers: [answer({ confidence: 4 }), answer({ class: "rejection", confidence: 0.6 })] });
    await preview(root);
    await classify(root);
    await vi.waitFor(() => expect(part(root, "classification")).not.toBeNull());
    expect(fake.requests).toHaveLength(2);
    expect(part(root, "class")?.textContent).toBe("Rejection");
    expect(part(root, "confidence")?.textContent).toBe("60 %");
  });

  it("explains instead of failing when the task is off, and sends nothing", async () => {
    const { root, fake, factory } = await openLog({ task: { provider: "anthropic", model: "claude-haiku-5-5", enabled: false, costLimitUsd: 0.1 } });
    await preview(root);
    await classify(root);
    expect(part(root, "classify-notice")?.textContent).toContain("mail classification task is switched off");
    expect(fake.requests).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("explains instead of failing when the provider of the task is not set up", async () => {
    const { root, fake } = await openLog({ withKey: false });
    await preview(root);
    await classify(root);
    expect(part(root, "classify-notice")?.textContent).toContain("Anthropic is not set up");
    expect(fake.requests).toHaveLength(0);
  });

  it("says that nothing leaves the device when Ollama is chosen for the task", async () => {
    const { root, fake, factory } = await openLog({ withKey: false, withOllama: true, task: OLLAMA_TASK });
    await preview(root);
    expect(part(root, "sends-local")?.textContent).toContain("Ollama (qwen3:14b), which runs on this device: nothing leaves it");
    expect(part(root, "sends")).toBeNull();
    await classify(root);
    await vi.waitFor(() => expect(part(root, "classification")).not.toBeNull());
    expect(factory).toHaveBeenCalledWith("ollama", PLACEHOLDER, expect.anything(), { task: "mail-classification", promptVersion: expect.stringMatching(/^mail-classification@/) });
    expect((fake.requests as StructuredRequest[])[0]?.model).toBe("qwen3:14b");
  });

  it("names the provider and model that get the text when the task is not local", async () => {
    const { root } = await openLog();
    await preview(root);
    expect(part(root, "sends")?.textContent).toContain("to Anthropic (claude-haiku-5-5)");
  });

  it("asks before sending when the model has no known price, and sends nothing on decline", async () => {
    const { root, fake } = await openLog({ task: { provider: "anthropic", model: "model-without-price", enabled: true, costLimitUsd: 0.1 } });
    await preview(root);
    await classify(root);
    expect(part(root, "cost")?.textContent).toContain("has no known price");
    expect(fake.requests).toHaveLength(0);
    await act(() => root.querySelector<HTMLButtonElement>('[data-choice="decline"]')?.click());
    expect(part(root, "cost")).toBeNull();
    expect(fake.requests).toHaveLength(0);
    await classify(root);
    await act(() => root.querySelector<HTMLButtonElement>('[data-choice="confirm"]')?.click());
    await vi.waitFor(() => expect(part(root, "classification")).not.toBeNull());
    expect(fake.requests).toHaveLength(1);
  });

  it("drops the result when the text is edited afterwards", async () => {
    const { root } = await openLog();
    await preview(root);
    await classify(root);
    await vi.waitFor(() => expect(part(root, "classification")).not.toBeNull());
    type(field(root), "Another text");
    expect(part(root, "classification")).toBeNull();
  });

  it("speaks German when the page does", async () => {
    const { root } = await openLog({ messages: de, answers: [answer({ class: "rejection", company: null })] });
    await preview(root, "Hallo Jordan,\n\nleider müssen wir Ihnen absagen.", de);
    await classify(root, de);
    await vi.waitFor(() => expect(part(root, "classification")).not.toBeNull());
    expect(part(root, "class")?.textContent).toBe("Absage");
    expect(part(root, "company")?.textContent).toBe("unbekannt");
    expect(part(root, "classification")?.textContent).toContain("Noch wird nichts gespeichert");
  });
});

describe("the link to the privacy page", () => {
  it("is under the send notice, opens the settings on the page and gives focus back to the link when they close", async () => {
    const { root, fake } = await openLog();
    await preview(root);
    const link = root.querySelector<HTMLButtonElement>('[data-part="sends"] ~ p [data-action="privacy"], [role="dialog"] [data-action="privacy"]')!;
    expect(link.textContent).toBe(en.privacyLink);

    await act(() => link.click());
    await vi.waitFor(() => expect(root.querySelector('.settings-dialog [data-section="privacy"]')).not.toBeNull());
    // The pasted mail is still there and nothing was sent.
    expect(field(root)?.value).toContain("Hello Jordan");
    expect(fake.requests).toHaveLength(0);

    await act(() => root.querySelector<HTMLButtonElement>('.settings-dialog button[aria-label="Close settings"]')?.click());
    await vi.waitFor(() => expect(root.querySelector(".settings-dialog")).toBeNull());
    expect(document.activeElement).toBe(link);
  });
});
