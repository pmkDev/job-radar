// @vitest-environment happy-dom
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_ENDPOINTS_STORAGE_KEY } from "../src/ai-endpoints.js";
import { AI_KEY_VARS, type AiKeyTester, type AiKeyTestResult } from "../src/ai-keys.js";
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
async function mount(options: { storage: KeyValueStore; messages?: Messages; testAiKey?: AiKeyTester; customEndpoints?: boolean; allowedEndpoints?: readonly string[]; saveFile?: (name: string, text: string) => void }): Promise<HTMLElement> {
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
      {...(options.customEndpoints ? { customEndpoints: true } : {})}
      {...(options.allowedEndpoints ? { allowedEndpoints: options.allowedEndpoints } : {})}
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

  it("clears the result of the test when the key is removed", async () => {
    const root = await mount({ storage: storage(), testAiKey: async () => ({ result: "failed", reason: "rejected" }) });
    const dialog = await aiSection(root);
    await type(dialog, AI_KEY);
    buttonOf(dialog, en.setup.dialog.ai.test).click();
    await vi.waitFor(() => expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testFailed.rejected));

    buttonOf(dialog, en.setup.dialog.ai.remove).click();

    await vi.waitFor(() => expect(dialog.querySelector(".ai-provider .tag")?.textContent).toBe(en.setup.dialog.ai.keyStates.missing));
    expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testHint);
    expect(dialog.querySelector(".ai-test")?.getAttribute("data-state")).toBe("idle");
  });

  it("does not show the result of a test that finishes after the key was removed", async () => {
    let finish: (result: AiKeyTestResult) => void = () => undefined;
    const testAiKey = vi.fn<AiKeyTester>(() => new Promise<AiKeyTestResult>((resolve) => (finish = resolve)));
    const dialog = await aiSection(await mount({ storage: storage(), testAiKey }));
    await type(dialog, AI_KEY);
    buttonOf(dialog, en.setup.dialog.ai.test).click();
    await vi.waitFor(() => expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testing));

    buttonOf(dialog, en.setup.dialog.ai.remove).click();
    await vi.waitFor(() => expect(dialog.querySelector(".ai-provider .tag")?.textContent).toBe(en.setup.dialog.ai.keyStates.missing));
    expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testHint);
    finish({ result: "working" });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testHint);
    expect(buttonOf(dialog, en.setup.dialog.ai.test).disabled).toBe(false);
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

    expect([...dialog.querySelectorAll(".ai-provider")].map((item) => item.getAttribute("data-provider"))).toEqual(["anthropic", "gemini", "openai", "ollama"]);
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

describe("the OpenAI and Ollama providers", () => {
  const providerBox = (dialog: HTMLElement, provider: string) => dialog.querySelector<HTMLElement>(`.ai-provider[data-provider="${provider}"]`)!;
  const tagOf = (dialog: HTMLElement, provider: string) => providerBox(dialog, provider).querySelector(".tag")?.textContent;
  const testText = (dialog: HTMLElement, provider: string) => providerBox(dialog, provider).querySelector(".ai-test")?.textContent;
  const endpointField = (dialog: HTMLElement, provider: string) => providerBox(dialog, provider).querySelector<HTMLInputElement>('.ai-endpoint input[type="text"]');
  const capability = (dialog: HTMLElement, provider: string, name: string) => providerBox(dialog, provider).querySelector(`[data-capability="${name}"]`)!;

  async function typeInto(field: HTMLInputElement, value: string): Promise<void> {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(field.value).toBe(value));
  }

  async function useEndpoint(dialog: HTMLElement, provider: string, value: string): Promise<void> {
    await typeInto(endpointField(dialog, provider)!, value);
    providerBox(dialog, provider).querySelector(".ai-endpoint")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  }

  const endpointStatus = (dialog: HTMLElement, provider: string) => providerBox(dialog, provider).querySelector(".ai-endpoint-status");

  it.each([
    ["openai", en],
    ["ollama", en],
    ["openai", de],
    ["ollama", de],
  ] as const)("lists %s with structured output and embeddings, and says why PDF input and web search are missing (%s)", async (provider, messages) => {
    const dialog = await aiSection(await mount({ storage: storage(), messages }), messages);
    const text = messages.setup.dialog.ai;

    expect(["structuredOutput", "embeddings"].map((name) => capability(dialog, provider, name).getAttribute("data-available"))).toEqual(["true", "true"]);
    expect(["pdfInput", "webSearch"].map((name) => capability(dialog, provider, name).getAttribute("data-available"))).toEqual(["false", "false"]);
    expect(capability(dialog, provider, "pdfInput").textContent).toContain(text.reasons[provider].pdfInput ?? "");
    expect(capability(dialog, provider, "webSearch").textContent).toContain(text.reasons[provider].webSearch ?? "");
    expect(providerBox(dialog, provider).querySelector(`input[aria-label="${text.keyLabel(text.providers[provider])}"]`)).not.toBeNull();
  });

  describe("the key", () => {
    it("is optional for Ollama: it can be tested without one", async () => {
      const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
      const dialog = await aiSection(await mount({ storage: storage(), testAiKey }));
      expect(tagOf(dialog, "ollama")).toBe(en.setup.dialog.ai.keyStates.optional);

      buttonOf(providerBox(dialog, "ollama"), en.setup.dialog.ai.test).click();

      await vi.waitFor(() => expect(testText(dialog, "ollama")).toBe(en.setup.dialog.ai.testWorking));
      expect(testAiKey).toHaveBeenCalledWith("ollama", "", "http://localhost:11434/v1");
    });

    it("is required for OpenAI: without one no request is sent", async () => {
      const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
      const dialog = await aiSection(await mount({ storage: storage(), testAiKey }));
      expect(tagOf(dialog, "openai")).toBe(en.setup.dialog.ai.keyStates.missing);

      buttonOf(providerBox(dialog, "openai"), en.setup.dialog.ai.test).click();

      await vi.waitFor(() => expect(testText(dialog, "openai")).toBe(en.setup.dialog.ai.noKeyToTest));
      expect(testAiKey).not.toHaveBeenCalled();
    });

    it("is tested with the endpoint of OpenAI, and never echoed", async () => {
      const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
      const dialog = await aiSection(await mount({ storage: storage(), testAiKey }));
      const box = providerBox(dialog, "openai");

      await type(box, AI_KEY);
      buttonOf(box, en.setup.dialog.ai.test).click();

      await vi.waitFor(() => expect(testText(dialog, "openai")).toBe(en.setup.dialog.ai.testWorking));
      expect(testAiKey).toHaveBeenCalledWith("openai", AI_KEY, "https://api.openai.com/v1");
      expect(dialog.innerHTML).not.toContain(AI_KEY);
    });

    it("is kept for the visit by default and remembered under its own name only when asked", async () => {
      const store = storage();
      const dialog = await aiSection(await mount({ storage: store }));
      for (const [provider, variable] of [["openai", AI_KEY_VARS.openai], ["ollama", AI_KEY_VARS.ollama]] as const) {
        const box = providerBox(dialog, provider);
        await type(box, `${AI_KEY}-${provider}`);
        buttonOf(box, en.setup.dialog.ai.save).click();
        await vi.waitFor(() => expect(tagOf(dialog, provider)).toBe(en.setup.dialog.ai.keyStates.saved));
        expect(storedKeys(store)[variable]).toBeUndefined();
        const remember = box.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
        remember.checked = true;
        remember.dispatchEvent(new Event("change", { bubbles: true }));
        await vi.waitFor(() => expect(storedKeys(store)[variable]).toBe(`${AI_KEY}-${provider}`));
      }

      const afterReload = await aiSection(await mount({ storage: store }));
      expect(tagOf(afterReload, "openai")).toBe(en.setup.dialog.ai.keyStates.saved);
      expect(tagOf(afterReload, "ollama")).toBe(en.setup.dialog.ai.keyStates.saved);
      expect(tagOf(afterReload, "anthropic")).toBe(en.setup.dialog.ai.keyStates.missing);
      expect(afterReload.innerHTML).not.toContain(AI_KEY);
      expect(store.values.get(AI_ENDPOINTS_STORAGE_KEY) ?? "").not.toContain(AI_KEY);
    });

    it.each([
      ["English", en],
      ["German", de],
    ])("explains in %s that Ollama needs no key", async (_name, messages) => {
      const dialog = await aiSection(await mount({ storage: storage(), messages }), messages);
      expect(providerBox(dialog, "ollama").querySelector(".ai-risk")?.textContent).toContain(messages.setup.dialog.ai.ollamaKey);
      expect(providerBox(dialog, "openai").querySelector(".ai-risk")?.textContent).toContain(messages.setup.dialog.ai.dedicatedKey("OpenAI"));
    });
  });

  describe("on the published page", () => {
    it.each([
      ["English", en],
      ["German", de],
    ])("fixes the endpoint and explains why in %s", async (_name, messages) => {
      const dialog = await aiSection(await mount({ storage: storage(), messages }), messages);
      const text = messages.setup.dialog.ai.endpoint;

      for (const [provider, endpoint] of [["openai", "https://api.openai.com/v1"], ["ollama", "http://localhost:11434/v1"]] as const) {
        expect(endpointField(dialog, provider)).toBeNull();
        expect(providerBox(dialog, provider).querySelector(".ai-endpoint")?.textContent).toContain(text.inUse(endpoint));
        expect(providerBox(dialog, provider).querySelector(".ai-endpoint")?.textContent).toContain(text.hostedNotice);
      }
    });

    it("ignores a custom endpoint left in the storage and tests with the fixed one", async () => {
      const store = storage({ [AI_ENDPOINTS_STORAGE_KEY]: JSON.stringify({ ollama: "http://localhost:1234/v1" }) });
      const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
      const dialog = await aiSection(await mount({ storage: store, testAiKey }));

      buttonOf(providerBox(dialog, "ollama"), en.setup.dialog.ai.test).click();

      await vi.waitFor(() => expect(testAiKey).toHaveBeenCalled());
      expect(testAiKey).toHaveBeenCalledWith("ollama", "", "http://localhost:11434/v1");
    });
  });

  describe("on a self-hosted build that lists AI endpoints", () => {
    const LISTED = "https://llm.example.invalid/v1";

    it("offers the endpoint field, accepts a listed endpoint and tests with it", async () => {
      const store = storage();
      const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
      const dialog = await aiSection(await mount({ storage: store, testAiKey, allowedEndpoints: [LISTED] }));
      expect(endpointField(dialog, "openai")?.value).toBe("https://api.openai.com/v1");

      await useEndpoint(dialog, "openai", LISTED);

      await vi.waitFor(() => expect(endpointStatus(dialog, "openai")?.textContent).toBe(en.setup.dialog.ai.endpoint.saved));
      expect(JSON.parse(store.values.get(AI_ENDPOINTS_STORAGE_KEY) ?? "{}")).toEqual({ openai: LISTED });
    });

    it("refuses an endpoint that is not listed, and keeps the one in use", async () => {
      const store = storage();
      const dialog = await aiSection(await mount({ storage: store, allowedEndpoints: [LISTED] }));

      await useEndpoint(dialog, "openai", "https://elsewhere.example.invalid/v1");

      await vi.waitFor(() => expect(endpointStatus(dialog, "openai")?.textContent).toBe(en.setup.dialog.ai.endpoint.problems["not-fixed"]));
      expect(store.values.has(AI_ENDPOINTS_STORAGE_KEY)).toBe(false);
    });

    it("drops a saved endpoint that is no longer listed", async () => {
      const store = storage({ [AI_ENDPOINTS_STORAGE_KEY]: JSON.stringify({ openai: "https://old.example.invalid/v1" }) });
      const dialog = await aiSection(await mount({ storage: store, allowedEndpoints: [LISTED] }));
      expect(providerBox(dialog, "openai").querySelector(".ai-endpoint")?.textContent).toContain(en.setup.dialog.ai.endpoint.inUse("https://api.openai.com/v1"));
    });
  });

  describe("in the local web app", () => {
    it("offers an endpoint field with the standard endpoint filled in", async () => {
      const dialog = await aiSection(await mount({ storage: storage(), customEndpoints: true }));
      expect(endpointField(dialog, "ollama")?.value).toBe("http://localhost:11434/v1");
      expect(endpointField(dialog, "openai")?.value).toBe("https://api.openai.com/v1");
      expect(providerBox(dialog, "ollama").querySelector(".ai-endpoint")?.textContent).toContain(en.setup.dialog.ai.endpoint.localHint);
      expect(providerBox(dialog, "ollama").textContent).not.toContain(en.setup.dialog.ai.endpoint.hostedNotice);
    });

    it.each([
      ["", "empty"],
      ["not an address", "not-a-url"],
      ["ftp://localhost/v1", "scheme"],
      ["http://llm.example.test/v1", "insecure"],
      ["https://user:secret@llm.example.test/v1", "credentials"],
      ["https://llm.example.test/v1?token=abc", "query"],
    ] as const)("rejects %j with a message and keeps the endpoint in use", async (value, problem) => {
      const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
      const store = storage();
      const dialog = await aiSection(await mount({ storage: store, testAiKey, customEndpoints: true }));

      await useEndpoint(dialog, "ollama", value);

      await vi.waitFor(() => expect(endpointStatus(dialog, "ollama")?.textContent).toBe(en.setup.dialog.ai.endpoint.problems[problem]));
      expect(endpointStatus(dialog, "ollama")?.getAttribute("role")).toBe("alert");
      expect(store.values.has(AI_ENDPOINTS_STORAGE_KEY)).toBe(false);
      expect(dialog.innerHTML).not.toContain("secret");
      buttonOf(providerBox(dialog, "ollama"), en.setup.dialog.ai.test).click();
      await vi.waitFor(() => expect(testAiKey).toHaveBeenCalledWith("ollama", "", "http://localhost:11434/v1"));
    });

    it("rejects the message in German too", async () => {
      const dialog = await aiSection(await mount({ storage: storage(), messages: de, customEndpoints: true }), de);
      await useEndpoint(dialog, "openai", "http://llm.example.test/v1");
      await vi.waitFor(() => expect(endpointStatus(dialog, "openai")?.textContent).toBe(de.setup.dialog.ai.endpoint.problems.insecure));
    });

    it("keeps a valid custom endpoint over a reload and tests with it", async () => {
      const store = storage();
      const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
      const dialog = await aiSection(await mount({ storage: store, testAiKey, customEndpoints: true }));

      await useEndpoint(dialog, "ollama", "http://localhost:1234");
      await vi.waitFor(() => expect(endpointStatus(dialog, "ollama")?.textContent).toBe(en.setup.dialog.ai.endpoint.saved));
      expect(JSON.parse(store.values.get(AI_ENDPOINTS_STORAGE_KEY) ?? "{}")).toEqual({ ollama: "http://localhost:1234/v1" });

      const afterReload = await aiSection(await mount({ storage: store, testAiKey, customEndpoints: true }));
      expect(endpointField(afterReload, "ollama")?.value).toBe("http://localhost:1234/v1");
      expect(endpointField(afterReload, "openai")?.value).toBe("https://api.openai.com/v1");
      buttonOf(providerBox(afterReload, "ollama"), en.setup.dialog.ai.test).click();
      await vi.waitFor(() => expect(testAiKey).toHaveBeenCalledWith("ollama", "", "http://localhost:1234/v1"));
    });

    it("drops a key test result when the endpoint changes, but not when it is saved unchanged", async () => {
      const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
      const dialog = await aiSection(await mount({ storage: storage(), testAiKey, customEndpoints: true }));
      buttonOf(providerBox(dialog, "ollama"), en.setup.dialog.ai.test).click();
      await vi.waitFor(() => expect(testText(dialog, "ollama")).toBe(en.setup.dialog.ai.testWorking));

      await useEndpoint(dialog, "ollama", "http://localhost:11434/v1");
      await vi.waitFor(() => expect(endpointStatus(dialog, "ollama")?.textContent).toBe(en.setup.dialog.ai.endpoint.saved));
      expect(testText(dialog, "ollama")).toBe(en.setup.dialog.ai.testWorking);

      await useEndpoint(dialog, "ollama", "http://localhost:1234");
      await vi.waitFor(() => expect(testText(dialog, "ollama") ?? "").not.toBe(en.setup.dialog.ai.testWorking));
    });

    it("goes back to the standard endpoint and stores nothing for it", async () => {
      const store = storage({ [AI_ENDPOINTS_STORAGE_KEY]: JSON.stringify({ ollama: "http://localhost:1234/v1" }) });
      const dialog = await aiSection(await mount({ storage: store, customEndpoints: true }));

      buttonOf(providerBox(dialog, "ollama"), en.setup.dialog.ai.endpoint.useStandard).click();

      await vi.waitFor(() => expect(endpointField(dialog, "ollama")?.value).toBe("http://localhost:11434/v1"));
      expect(JSON.parse(store.values.get(AI_ENDPOINTS_STORAGE_KEY) ?? "{}")).toEqual({});
      expect(buttonOf(providerBox(dialog, "ollama"), en.setup.dialog.ai.endpoint.useStandard)).toBeUndefined();
    });

    it("drops a stored endpoint that is no longer valid", async () => {
      const store = storage({ [AI_ENDPOINTS_STORAGE_KEY]: JSON.stringify({ ollama: "http://llm.example.test/v1", openai: 5 }) });
      const dialog = await aiSection(await mount({ storage: store, customEndpoints: true }));
      expect(endpointField(dialog, "ollama")?.value).toBe("http://localhost:11434/v1");
      expect(endpointField(dialog, "openai")?.value).toBe("https://api.openai.com/v1");
    });
  });

  describe("the Ollama setup help", () => {
    it.each([
      ["English", en],
      ["German", de],
    ])("names the origin setting for each operating system, the permission prompt and Safari in %s", async (_name, messages) => {
      const dialog = await aiSection(await mount({ storage: storage(), messages }), messages);
      const help = providerBox(dialog, "ollama").querySelector<HTMLElement>(".ai-ollama-help")!;
      const text = messages.setup.dialog.ai.ollama;

      for (const system of ["macos", "linux", "windows"] as const) {
        const item = help.querySelector(`[data-system="${system}"]`)!;
        expect(item.textContent).toContain(text.systems[system].name);
        expect(item.textContent).toContain("OLLAMA_ORIGINS");
        expect(item.textContent).toContain("https://pmkdev.github.io");
        expect(item.textContent).toContain(text.systems[system].note);
      }
      expect(help.querySelector('[data-system="macos"]')?.textContent).toContain("launchctl setenv");
      expect(help.querySelector('[data-system="linux"]')?.textContent).toContain("systemctl");
      expect(help.querySelector('[data-system="windows"]')?.textContent).toContain("setx");
      expect(help.textContent).toContain(text.originSetting("https://pmkdev.github.io"));
      expect(help.textContent).toContain(text.permission);
      expect(help.textContent).toContain(text.safari);
      expect(help.textContent).toContain(text.model("qwen3:14b"));
      expect(providerBox(dialog, "openai").querySelector(".ai-ollama-help")).toBeNull();
    });

    it("is shown with the endpoint field in the local web app too", async () => {
      const dialog = await aiSection(await mount({ storage: storage(), customEndpoints: true }));
      expect(providerBox(dialog, "ollama").querySelector(".ai-ollama-help")).not.toBeNull();
    });

    it("answers a missing model with its own text", async () => {
      const dialog = await aiSection(await mount({ storage: storage(), testAiKey: async () => ({ result: "failed", reason: "model-missing" }) }));

      buttonOf(providerBox(dialog, "ollama"), en.setup.dialog.ai.test).click();

      await vi.waitFor(() => expect(testText(dialog, "ollama")).toBe(en.setup.dialog.ai.testFailed["model-missing"]));
    });

    it("answers a failed connection to Ollama with the origin and permission hint", async () => {
      const dialog = await aiSection(await mount({ storage: storage(), testAiKey: async () => ({ result: "failed", reason: "ollama-unreachable" }) }));

      buttonOf(providerBox(dialog, "ollama"), en.setup.dialog.ai.test).click();

      await vi.waitFor(() => expect(testText(dialog, "ollama")).toBe(en.setup.dialog.ai.testFailed["ollama-unreachable"]));
      expect(testText(dialog, "ollama")).toContain("origin");
    });
  });
});
