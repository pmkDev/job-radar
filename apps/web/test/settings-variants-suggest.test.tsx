// @vitest-environment happy-dom
import { render } from "preact";
import { fakeAiProvider, MAX_PROFILE_VARIANTS, parseProfile, PROFILE_SCHEMA_VERSION, type AiCapabilities, type Profile, type ProfileStore, type ProfileVariant } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiProviderFactory } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { indexedDbProfileStore } from "../src/indexeddb-profile-store.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const PLACEHOLDER = "placeholder-ai-key";
const plugins = [fakeBoard("fakeboard", "Fake Board")];
const TEXT_ONLY: AiCapabilities = { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false };

/** An invented profile with three facts and the given variants. */
const profileWith = (variants: ProfileVariant[] = []): Profile =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "suggestion-ui-tests",
    profileVersion: 1,
    master: {
      positions: [{ id: "pos-lead", title: "Lead", company: "Beispiel Software GmbH", start: "2021-03", achievements: [] }],
      skills: [
        { id: "skill-typescript", name: "TypeScript", years: 8 },
        { id: "skill-llm", name: "LLM-Anwendungen" },
      ],
      languages: [],
      education: [],
      certifications: [],
      contact: [{ id: "contact-email", kind: "email", value: "jordan.beispiel@example.com" }],
    },
    variants,
  });

/** What the model answers: three directions, one of which builds on an invented fact only. */
const SUGGESTIONS = {
  variants: [
    { label: "Engineering Management", targetRole: "Engineering Manager", rolePresets: [], skillWeights: [{ skill: "TypeScript", weight: 3 }], regions: ["dach"], seniority: ["lead"], factIds: ["pos-lead"] },
    { label: "Applied AI Engineering", targetRole: "AI Engineer", rolePresets: ["backend"], skillWeights: [{ skill: "LLM-Anwendungen", weight: 5 }], regions: [], seniority: [], factIds: ["skill-llm"] },
    { label: "Platform Engineering", targetRole: "Platform Engineer", rolePresets: [], skillWeights: [], regions: [], seniority: ["senior"], factIds: ["skill-typescript"] },
  ],
};

let container: HTMLElement | undefined;

function storage(task?: object) {
  return memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: PLACEHOLDER }),
    ...(task ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ "cv-extraction": task }) } : {}),
  });
}

async function mount(store: ProfileStore, messages: Messages, answers: readonly string[] = [JSON.stringify(SUGGESTIONS)], browserStorage = storage(), delayMs = 0) {
  const fake = fakeAiProvider({ capabilities: TEXT_ONLY, structured: answers });
  const slow = { ...fake.provider, generateStructured: async (request: Parameters<NonNullable<typeof fake.provider.generateStructured>>[0]) => {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return fake.provider.generateStructured!(request);
  } };
  const factory = vi.fn<AiProviderFactory>(() => (delayMs > 0 ? slow : fake.provider));
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={messages}
      storage={browserStorage}
      markStore={memoryMarkStore()}
      plugins={plugins}
      profileStore={store}
      createAiProvider={factory}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  const dialog = await openSettings(container, "variants", messages);
  await vi.waitFor(() => expect(dialog.querySelector("[data-variants]")).not.toBeNull());
  return { dialog, fake, factory };
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const button = (root: HTMLElement, label: string) => {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === label || candidate.getAttribute("aria-label") === label);
  if (!found) throw new Error(`No button ${label}`);
  return found;
};
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const stored = async (store: ProfileStore) => (await store.load())!;

async function askForSuggestions(dialog: HTMLElement, messages: Messages) {
  const text = messages.setup.dialog.variants.suggest;
  button(dialog, text.button).click();
  await vi.waitFor(() => expect(dialog.querySelector('[data-suggest="confirm"]')).not.toBeNull());
  button(dialog, text.confirmSend(messages.setup.dialog.aiTasks.providers.anthropic)).click();
  await vi.waitFor(() => expect(dialog.querySelector('[data-suggest="shown"]')).not.toBeNull());
}

describe.each([
  ["English", en],
  ["German", de],
] as const)("variant suggestions in %s", (_language, messages) => {
  const text = messages.setup.dialog.variants;
  const suggest = text.suggest;

  it("names the provider before anything is sent, then accepts one suggestion, edits one and discards one; only the first two are stored", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    const saved = await store.save(profileWith());
    const { dialog, fake, factory } = await mount(store, messages);

    button(dialog, suggest.button).click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-suggest="confirm"]')).not.toBeNull());
    expect(dialog.querySelector('[data-suggest="confirm"]')?.textContent).toContain(messages.setup.dialog.aiTasks.providers.anthropic);
    expect(fake.requests).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();

    button(dialog, suggest.confirmSend(messages.setup.dialog.aiTasks.providers.anthropic)).click();
    await vi.waitFor(() => expect(dialog.querySelectorAll("[data-suggestion]")).toHaveLength(3));
    expect(fake.requests).toHaveLength(1);
    expect(JSON.stringify(fake.requests)).not.toContain("jordan.beispiel@example.com");
    expect((await stored(store)).variants).toEqual([]);

    // Accept the first.
    button(dialog, suggest.accept("Engineering Management")).click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-variant="engineering-management"]')).not.toBeNull());
    expect(dialog.querySelectorAll("[data-suggestion]")).toHaveLength(2);

    // Edit the second: the form opens with its values; the stored variant has the edited target role.
    button(dialog, suggest.edit("Applied AI Engineering")).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-variant-form]")).not.toBeNull());
    const target = dialog.querySelector<HTMLInputElement>('[data-variant-form] [data-field="targetRole"]')!;
    expect(target.value).toBe("AI Engineer");
    target.value = "Senior AI Engineer";
    target.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    button(dialog, text.save).click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-variant="applied-ai-engineering"]')).not.toBeNull());
    expect(dialog.querySelectorAll("[data-suggestion]")).toHaveLength(1);

    // Discard the third.
    button(dialog, suggest.discard("Platform Engineering")).click();
    await vi.waitFor(() => expect(dialog.querySelectorAll("[data-suggestion]")).toHaveLength(0));

    const after = await stored(store);
    expect(after.variants.map(({ id }) => id)).toEqual(["engineering-management", "applied-ai-engineering"]);
    expect(after.variants.map(({ targetRole }) => targetRole)).toEqual(["Engineering Manager", "Senior AI Engineer"]);
    expect(after.variants[0]).toMatchObject({ conditions: { regions: ["dach"] }, seniority: ["lead"], factIds: ["pos-lead"] });
    expect(after.master).toEqual(saved.master);
    expect(after.profileVersion).toBeGreaterThan(saved.profileVersion);
  });

  it("links the send notice to the privacy page and returns focus to the link from there", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    await store.save(profileWith());
    const { dialog, fake } = await mount(store, messages);
    button(dialog, suggest.button).click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-suggest="confirm"]')).not.toBeNull());

    const link = dialog.querySelector<HTMLButtonElement>('[data-suggest="confirm"] [data-action="privacy"]')!;
    expect(link.textContent).toBe(messages.privacyLink);
    link.click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-section="privacy"]')).not.toBeNull());
    const back = dialog.querySelector<HTMLButtonElement>('[data-action="privacy-back"]')!;
    expect(back.textContent).toBe(messages.setup.dialog.privacy.back(messages.setup.dialog.sections.variants));
    await vi.waitFor(() => expect(document.activeElement).toBe(back));

    back.click();
    await vi.waitFor(() => expect(document.activeElement).toBe(dialog.querySelector('[data-suggest="confirm"] [data-action="privacy"]')));
    expect(dialog.querySelector('[data-suggest="confirm"]')).not.toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it("asks again with the cost when the estimate is above the limit of the task, and sends only after that press", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    await store.save(profileWith());
    const { dialog, fake } = await mount(store, messages, undefined, storage({ provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.000001 }));

    button(dialog, suggest.button).click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-suggest="cost"]')).not.toBeNull());
    expect(dialog.querySelector('[data-suggest="cost"]')?.textContent).toContain(suggest.cost.hint);
    expect(fake.requests).toHaveLength(0);

    button(dialog, messages.setup.dialog.profile.confirmSendCost(messages.setup.dialog.aiTasks.providers.anthropic)).click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-suggest="shown"]')).not.toBeNull());
    expect(fake.requests).toHaveLength(1);
  });

  it("keeps a suggestion whose edit form is cancelled, and stores nothing", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    const saved = await store.save(profileWith());
    const { dialog } = await mount(store, messages);
    await askForSuggestions(dialog, messages);
    button(dialog, suggest.edit("Platform Engineering")).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-variant-form]")).not.toBeNull());
    button(dialog, text.cancel).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-variant-form]")).toBeNull());
    expect(dialog.querySelectorAll("[data-suggestion]")).toHaveLength(3);
    expect(await stored(store)).toEqual(saved);
  });

  it("shows nothing as a suggestion when it builds on no fact of the profile", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    await store.save(profileWith());
    const invented = { variants: [{ ...SUGGESTIONS.variants[0], factIds: ["pos-invented"] }, SUGGESTIONS.variants[1]] };
    const { dialog } = await mount(store, messages, [JSON.stringify(invented)]);
    await askForSuggestions(dialog, messages);
    expect(dialog.querySelectorAll("[data-suggestion]")).toHaveLength(1);
    expect(dialog.querySelector("[data-suggestion]")?.getAttribute("data-suggestion")).toBe("applied-ai-engineering");
    expect(dialog.querySelector("[data-suggest-note]")).not.toBeNull();
  });

  it("ignores the answer of a request that was cancelled", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    await store.save(profileWith());
    const { dialog, fake } = await mount(store, messages, [JSON.stringify(SUGGESTIONS)], storage(), 50);
    button(dialog, suggest.button).click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-suggest="confirm"]')).not.toBeNull());
    button(dialog, suggest.confirmSend(messages.setup.dialog.aiTasks.providers.anthropic)).click();
    await settle();
    await vi.waitFor(() => expect(dialog.querySelector('[data-suggest="running"]')).not.toBeNull());
    button(dialog, suggest.cancel).click();
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(dialog.querySelector('[data-suggest="shown"]')).toBeNull();
    expect(dialog.querySelector('[data-suggest="running"]')).toBeNull();
    expect(dialog.querySelectorAll("[data-suggestion]")).toHaveLength(0);
  });

  it("shows the failure and stores nothing when the model's answer is unusable", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    const saved = await store.save(profileWith());
    const { dialog } = await mount(store, messages, ["not json", "still not json"]);
    await askForSuggestions(dialog, messages);
    expect(dialog.querySelector("[data-suggest-failure]")).not.toBeNull();
    expect(dialog.querySelectorAll("[data-suggestion]")).toHaveLength(0);
    expect(await stored(store)).toEqual(saved);
  });

  it("offers no suggestion once the profile holds the most variants", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    await store.save(profileWith(Array.from({ length: MAX_PROFILE_VARIANTS }, (_, n) => ({ id: `v-${n}`, label: `V${n}`, targetRole: "R", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] }))));
    const { dialog } = await mount(store, messages);
    expect(button(dialog, suggest.button).disabled).toBe(true);
  });

  it("explains why it cannot suggest when CV extraction is switched off", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    await store.save(profileWith());
    const { dialog } = await mount(store, messages, undefined, storage({ provider: "anthropic", model: "claude-sonnet-5-5", enabled: false, costLimitUsd: 0.5 }));
    expect(button(dialog, suggest.button).disabled).toBe(true);
    expect(dialog.querySelector("[data-suggest-unavailable]")?.textContent).toBe(messages.setup.dialog.profile.cannotRun.off);
  });
});
