// @vitest-environment happy-dom
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiKeyTester } from "../src/ai-keys.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { KEY, keyedAggregator } from "./support/keyed-plugin.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const AI_KEY = "placeholder-ai-key";
const plugins = [fakeBoard("fakeboard", "Fake Board"), keyedAggregator("keyed", "Keyed")];
const AI_VAR = AI_KEY_VARS.anthropic;

let container: HTMLElement | undefined;

function storage(extra: Record<string, string> = {}): KeyValueStore & { values: Map<string, string> } {
  return memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }), ...extra });
}

const storedKeys = (store: { values: Map<string, string> }): Record<string, string> => JSON.parse(store.values.get(KEYS_STORAGE_KEY) ?? "{}");

/** Mounts the app, like opening the page; mounting again with the same storage is a reload. */
async function mount(options: { storage: KeyValueStore; messages?: Messages; testAiKey?: AiKeyTester; saveFile?: (name: string, text: string) => void }): Promise<HTMLElement> {
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={options.messages ?? en}
      storage={options.storage}
      markStore={memoryMarkStore()}
      plugins={plugins}
      {...(options.testAiKey ? { testAiKey: options.testAiKey } : {})}
      {...(options.saveFile ? { saveFile: options.saveFile } : {})}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const aiSection = (root: HTMLElement, messages: Messages = en) => openSettings(root, "ai", messages);
const buttonOf = (dialog: HTMLElement, label: string) => [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === label)!;

async function type(dialog: HTMLElement, value: string): Promise<void> {
  const field = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(field.value).toBe(value));
}

async function useKey(dialog: HTMLElement, value = AI_KEY): Promise<void> {
  await type(dialog, value);
  buttonOf(dialog, en.setup.dialog.ai.save).click();
  await vi.waitFor(() => expect(dialog.querySelector(".ai-provider .tag")?.textContent).toBe(en.setup.dialog.ai.keyStates.saved));
}

const rememberBox = (dialog: HTMLElement) => dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

async function toggleRemember(dialog: HTMLElement, on: boolean): Promise<void> {
  const box = rememberBox(dialog);
  box.checked = on;
  box.dispatchEvent(new Event("change", { bubbles: true }));
  await vi.waitFor(() => expect(box.checked).toBe(on));
}

describe("testing an AI key", () => {
  it("shows a working result without echoing the key", async () => {
    const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
    const root = await mount({ storage: storage(), testAiKey });
    const dialog = await aiSection(root);

    await type(dialog, AI_KEY);
    buttonOf(dialog, en.setup.dialog.ai.test).click();

    await vi.waitFor(() => expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testWorking));
    expect(testAiKey).toHaveBeenCalledWith("anthropic", AI_KEY);
    expect(dialog.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe("");
    expect(root.innerHTML).not.toContain(AI_KEY);
    expect(root.textContent).not.toContain(AI_KEY);
  });

  it("shows a failed result with its reason, without echoing the key", async () => {
    const root = await mount({ storage: storage(), testAiKey: async () => ({ result: "failed", reason: "rejected" }) });
    const dialog = await aiSection(root);

    await type(dialog, AI_KEY);
    buttonOf(dialog, en.setup.dialog.ai.test).click();

    await vi.waitFor(() => expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testFailed.rejected));
    expect(dialog.querySelector(".ai-test")?.getAttribute("data-state")).toBe("failed");
    expect(root.innerHTML).not.toContain(AI_KEY);
  });

  it("asks for a key instead of sending a request when there is none", async () => {
    const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
    const root = await mount({ storage: storage(), testAiKey });
    const dialog = await aiSection(root);

    buttonOf(dialog, en.setup.dialog.ai.test).click();

    await vi.waitFor(() => expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.noKeyToTest));
    expect(testAiKey).not.toHaveBeenCalled();
  });

  it("has no test button where the app cannot send the request", async () => {
    const dialog = await aiSection(await mount({ storage: storage() }));
    expect(buttonOf(dialog, en.setup.dialog.ai.test)).toBeUndefined();
    expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.noTest);
  });
});

describe("keeping an AI key", () => {
  it("forgets the key on a reload by default and never writes it to the storage", async () => {
    const store = storage();
    const dialog = await aiSection(await mount({ storage: store }));
    await useKey(dialog);
    expect(dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false);

    const afterReload = await aiSection(await mount({ storage: store }));
    expect(afterReload.querySelector(".ai-provider .tag")?.textContent).toBe(en.setup.dialog.ai.keyStates.missing);
    expect([...store.values.values()].join("")).not.toContain(AI_KEY);
  });

  it("keeps the key over a reload when remember is on, in the existing key entry", async () => {
    const store = storage();
    const dialog = await aiSection(await mount({ storage: store }));
    await useKey(dialog);
    await toggleRemember(dialog, true);

    await vi.waitFor(() => expect(storedKeys(store)).toEqual({ [AI_VAR]: AI_KEY }));
    const afterReload = await aiSection(await mount({ storage: store }));
    expect(afterReload.querySelector(".ai-provider .tag")?.textContent).toBe(en.setup.dialog.ai.keyStates.saved);
    expect(rememberBox(afterReload).checked).toBe(true);
    expect(afterReload.innerHTML).not.toContain(AI_KEY);
  });

  it("removes the stored key when remember is turned off, and keeps it for the visit", async () => {
    const store = storage({ [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_VAR]: AI_KEY }) });
    const dialog = await aiSection(await mount({ storage: store }));

    await toggleRemember(dialog, false);

    await vi.waitFor(() => expect(storedKeys(store)).toEqual({}));
    expect(dialog.querySelector(".ai-provider .tag")?.textContent).toBe(en.setup.dialog.ai.keyStates.saved);
    const afterReload = await aiSection(await mount({ storage: store }));
    expect(afterReload.querySelector(".ai-provider .tag")?.textContent).toBe(en.setup.dialog.ai.keyStates.missing);
  });

  it("removes a remembered key with Remove key", async () => {
    const store = storage({ [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_VAR]: AI_KEY }) });
    const dialog = await aiSection(await mount({ storage: store }));

    buttonOf(dialog, en.setup.dialog.ai.remove).click();

    await vi.waitFor(() => expect(storedKeys(store)).toEqual({}));
    expect(rememberBox(dialog).checked).toBe(false);
  });
});

describe("source keys and the settings file", () => {
  it("keeps source keys as they are when an AI key is used, remembered or turned off", async () => {
    const store = storage({ [KEYS_STORAGE_KEY]: JSON.stringify({ JOB_RADAR_KEYED_API_KEY: KEY }) });
    const dialog = await aiSection(await mount({ storage: store }));

    await useKey(dialog);
    expect(storedKeys(store)).toEqual({ JOB_RADAR_KEYED_API_KEY: KEY });
    await toggleRemember(dialog, true);
    await vi.waitFor(() => expect(storedKeys(store)).toEqual({ JOB_RADAR_KEYED_API_KEY: KEY, [AI_VAR]: AI_KEY }));
    await toggleRemember(dialog, false);
    await vi.waitFor(() => expect(storedKeys(store)).toEqual({ JOB_RADAR_KEYED_API_KEY: KEY }));
  });

  it("keeps a remembered AI key when a source key is saved", async () => {
    const store = storage({ [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_VAR]: AI_KEY }) });
    const root = await mount({ storage: store });
    const dialog = await openSettings(root, "keys");
    const form = dialog.querySelector('form[data-key="JOB_RADAR_KEYED_API_KEY"]')!;
    const field = form.querySelector<HTMLInputElement>('input[type="password"]')!;
    field.value = KEY;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(field.value).toBe(KEY));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(storedKeys(store)).toEqual({ [AI_VAR]: AI_KEY, JOB_RADAR_KEYED_API_KEY: KEY }));
  });

  it("does not put the AI key into the exported settings file", async () => {
    const saved: string[] = [];
    const store = storage({ [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_VAR]: AI_KEY }) });
    const root = await mount({ storage: store, saveFile: (_name, text) => saved.push(text) });
    await useKeyIn(root);
    const dialog = await openSettings(root, "data");

    buttonOf(dialog, en.setup.settings.export).click();

    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).not.toContain(AI_KEY);
    expect(saved[0]).not.toContain(AI_VAR);
  });
});

async function useKeyIn(root: HTMLElement): Promise<void> {
  const dialog = await aiSection(root);
  await useKey(dialog, `${AI_KEY}-new`);
  dialog.closest(".dialog-backdrop")?.querySelector<HTMLButtonElement>(".dialog-header .icon-button")?.click();
  await vi.waitFor(() => expect(root.querySelector(".settings-dialog")).toBeNull());
}

describe("capabilities and the risk notice", () => {
  it("lists each capability of Anthropic and says why embeddings are missing", async () => {
    const dialog = await aiSection(await mount({ storage: storage() }));
    const item = (capability: string) => dialog.querySelector(`[data-capability="${capability}"]`)!;

    expect(["structuredOutput", "pdfInput", "webSearch"].map((name) => item(name).getAttribute("data-available"))).toEqual(["true", "true", "true"]);
    expect(item("embeddings").getAttribute("data-available")).toBe("false");
    expect(item("embeddings").textContent).toContain(en.setup.dialog.ai.reasons.anthropic.embeddings);
  });

  it.each([
    ["English", en],
    ["German", de],
  ])("shows the risk notice and the dedicated-key recommendation in %s", async (_name, messages) => {
    const dialog = await aiSection(await mount({ storage: storage(), messages }), messages);
    const text = messages.setup.dialog.ai;

    expect(dialog.querySelector(".ai-risk")?.textContent).toContain(text.riskNotice);
    expect(dialog.querySelector(".ai-risk")?.textContent).toContain(text.dedicatedKey(text.providers.anthropic));
    expect(dialog.textContent).toContain(text.reasons.anthropic.embeddings ?? "");
  });

  it("has the section in the dialog's list in both languages", () => {
    expect(en.setup.dialog.sections.ai).toBe("AI providers");
    expect(de.setup.dialog.sections.ai).toBe("KI-Anbieter");
  });
});

describe("the Gemini provider", () => {
  const GEMINI_VAR = AI_KEY_VARS.gemini;
  const providerBox = (dialog: HTMLElement, provider: string) => dialog.querySelector<HTMLElement>(`.ai-provider[data-provider="${provider}"]`)!;
  const tagOf = (dialog: HTMLElement, provider: string) => providerBox(dialog, provider).querySelector(".tag")?.textContent;

  async function useGeminiKey(dialog: HTMLElement, value = AI_KEY): Promise<void> {
    const box = providerBox(dialog, "gemini");
    await type(box, value);
    buttonOf(box, en.setup.dialog.ai.save).click();
    await vi.waitFor(() => expect(tagOf(dialog, "gemini")).toBe(en.setup.dialog.ai.keyStates.saved));
  }

  it("is listed next to Anthropic with every capability and no missing reason", async () => {
    const dialog = await aiSection(await mount({ storage: storage() }));
    const box = providerBox(dialog, "gemini");

    expect([...dialog.querySelectorAll(".ai-provider")].map((item) => item.getAttribute("data-provider"))).toEqual(["anthropic", "gemini"]);
    expect(box.querySelector("[data-capability]")).not.toBeNull();
    const available = [...box.querySelectorAll("[data-capability]")].map((item) => [item.getAttribute("data-capability"), item.getAttribute("data-available")]);
    expect(available).toEqual([
      ["structuredOutput", "true"],
      ["pdfInput", "true"],
      ["embeddings", "true"],
      ["webSearch", "true"],
    ]);
    expect(box.textContent).not.toContain(en.setup.dialog.ai.noReason);
    expect(box.textContent).toContain(en.setup.dialog.ai.dedicatedKey("Gemini"));
  });

  it.each([
    ["English", en],
    ["German", de],
  ])("names the provider and its key field in %s", async (_name, messages) => {
    const dialog = await aiSection(await mount({ storage: storage(), messages }), messages);
    const text = messages.setup.dialog.ai;
    expect(providerBox(dialog, "gemini").querySelector(`input[aria-label="${text.keyLabel(text.providers.gemini)}"]`)).not.toBeNull();
    expect(providerBox(dialog, "gemini").textContent).toContain(text.dedicatedKey(text.providers.gemini));
  });

  it("uses a key for Gemini without touching Anthropic, and tests it as Gemini's", async () => {
    const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
    const dialog = await aiSection(await mount({ storage: storage(), testAiKey }));

    await useGeminiKey(dialog);
    expect(tagOf(dialog, "anthropic")).toBe(en.setup.dialog.ai.keyStates.missing);
    buttonOf(providerBox(dialog, "gemini"), en.setup.dialog.ai.test).click();

    await vi.waitFor(() => expect(providerBox(dialog, "gemini").querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testWorking));
    expect(testAiKey).toHaveBeenCalledWith("gemini", AI_KEY);
    expect(providerBox(dialog, "anthropic").querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testHint);
    expect(dialog.innerHTML).not.toContain(AI_KEY);
  });

  it("shows a failed test without echoing the key", async () => {
    const root = await mount({ storage: storage(), testAiKey: async () => ({ result: "failed", reason: "rejected" }) });
    const dialog = await aiSection(root);

    await useGeminiKey(dialog);
    buttonOf(providerBox(dialog, "gemini"), en.setup.dialog.ai.test).click();

    await vi.waitFor(() => expect(providerBox(dialog, "gemini").querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testFailed.rejected));
    expect(root.innerHTML).not.toContain(AI_KEY);
  });

  it("forgets the key on a reload by default and remembers it only when asked, under its own name", async () => {
    const store = storage();
    const dialog = await aiSection(await mount({ storage: store }));
    await useGeminiKey(dialog);
    expect([...store.values.values()].join("")).not.toContain(AI_KEY);
    expect((await aiSection(await mount({ storage: store }))).querySelector(".tag")?.textContent).toBe(en.setup.dialog.ai.keyStates.missing);

    const again = await aiSection(await mount({ storage: store }));
    await useGeminiKey(again);
    const box = providerBox(again, "gemini").querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(storedKeys(store)).toEqual({ [GEMINI_VAR]: AI_KEY }));

    const afterReload = await aiSection(await mount({ storage: store }));
    expect(tagOf(afterReload, "gemini")).toBe(en.setup.dialog.ai.keyStates.saved);
    expect(tagOf(afterReload, "anthropic")).toBe(en.setup.dialog.ai.keyStates.missing);
    expect(providerBox(afterReload, "gemini").querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
    expect(afterReload.innerHTML).not.toContain(AI_KEY);

    buttonOf(providerBox(afterReload, "gemini"), en.setup.dialog.ai.remove).click();
    await vi.waitFor(() => expect(storedKeys(store)).toEqual({}));
  });

  it("keeps both providers' remembered keys apart", async () => {
    const store = storage({ [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_VAR]: AI_KEY, [GEMINI_VAR]: `${AI_KEY}-gemini` }) });
    const dialog = await aiSection(await mount({ storage: store }));
    expect(tagOf(dialog, "anthropic")).toBe(en.setup.dialog.ai.keyStates.saved);
    expect(tagOf(dialog, "gemini")).toBe(en.setup.dialog.ai.keyStates.saved);

    buttonOf(providerBox(dialog, "gemini"), en.setup.dialog.ai.remove).click();

    await vi.waitFor(() => expect(storedKeys(store)).toEqual({ [AI_VAR]: AI_KEY }));
    expect(tagOf(dialog, "anthropic")).toBe(en.setup.dialog.ai.keyStates.saved);
  });
});
