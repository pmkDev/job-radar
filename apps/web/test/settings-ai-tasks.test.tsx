// @vitest-environment happy-dom
import { render } from "preact";
import { AI_TASK_IDS, defaultAiTaskSettings, suggestedAiModel } from "@job-radar/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY, loadAiTaskSettings } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const PLACEHOLDER = "placeholder-ai-key";
const plugins = [fakeBoard("fakeboard", "Fake Board")];

let container: HTMLElement | undefined;

/** Browser storage with the setup done and the given AI providers' keys remembered. */
function storage(providers: readonly ("anthropic" | "gemini" | "ollama")[] = [], extra: Record<string, string> = {}): KeyValueStore & { values: Map<string, string> } {
  const keys = Object.fromEntries(providers.map((provider) => [AI_KEY_VARS[provider], PLACEHOLDER]));
  return memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify(keys),
    ...extra,
  });
}

/** Mounts the app, like opening the page; mounting again with the same storage is a reload. */
async function mount(store: KeyValueStore, messages: Messages = en): Promise<HTMLElement> {
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(<App load={async () => radarView(plugins, { jobs: [], sources: [] })} messages={messages} storage={store} markStore={memoryMarkStore()} plugins={plugins} />, container);
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const page = (root: HTMLElement, messages: Messages = en) => openSettings(root, "aiTasks", messages);
const row = (dialog: HTMLElement, task: string) => dialog.querySelector<HTMLElement>(`.ai-task[data-task="${task}"]`)!;
const switchOf = (dialog: HTMLElement, task: string) => row(dialog, task).querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const providerOf = (dialog: HTMLElement, task: string) => row(dialog, task).querySelector<HTMLSelectElement>("select")!;
const modelOf = (dialog: HTMLElement, task: string) => row(dialog, task).querySelector<HTMLInputElement>('input[type="text"]')!;
const limitOf = (dialog: HTMLElement, task: string) => row(dialog, task).querySelector<HTMLInputElement>('input[type="number"]')!;
const optionOf = (dialog: HTMLElement, task: string, provider: string) => providerOf(dialog, task).querySelector<HTMLOptionElement>(`option[value="${provider}"]`)!;
const warning = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[data-warning="same-family"]')!;
const saved = (store: { values: Map<string, string> }) => JSON.parse(store.values.get(AI_TASKS_STORAGE_KEY) ?? "{}");

async function change(element: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> {
  element.value = value;
  element.dispatchEvent(new Event("change", { bubbles: true }));
  await vi.waitFor(() => expect(element.value).toBe(value));
}

async function toggle(box: HTMLInputElement, on: boolean): Promise<void> {
  box.checked = on;
  box.dispatchEvent(new Event("change", { bubbles: true }));
  await vi.waitFor(() => expect(box.checked).toBe(on));
}

describe("the AI tasks page", () => {
  it("lists every task of the registry with its switch, provider, model and cost limit", async () => {
    const dialog = await page(await mount(storage()));
    const defaults = defaultAiTaskSettings();

    expect([...dialog.querySelectorAll(".ai-task")].map((item) => item.getAttribute("data-task"))).toEqual([...AI_TASK_IDS]);
    for (const task of AI_TASK_IDS) {
      expect(row(dialog, task).textContent).toContain(en.setup.dialog.aiTasks.tasks[task]);
      expect(switchOf(dialog, task).checked).toBe(defaults[task].enabled);
      expect(providerOf(dialog, task).value).toBe(defaults[task].provider);
      expect(modelOf(dialog, task).value).toBe(defaults[task].model);
      expect(Number(limitOf(dialog, task).value)).toBe(defaults[task].costLimitUsd);
    }
  });

  it("keeps a changed value across a reload", async () => {
    const store = storage(["anthropic", "gemini"]);
    let dialog = await page(await mount(store));

    await change(limitOf(dialog, "reranking"), "2.5");
    await change(modelOf(dialog, "explanation"), "claude-opus-5-5");
    await change(providerOf(dialog, "mail-classification"), "gemini");
    await toggle(switchOf(dialog, "judge"), true);
    await toggle(switchOf(dialog, "research"), false);

    dialog = await page(await mount(store));
    expect(Number(limitOf(dialog, "reranking").value)).toBe(2.5);
    expect(modelOf(dialog, "explanation").value).toBe("claude-opus-5-5");
    expect(providerOf(dialog, "mail-classification").value).toBe("gemini");
    expect(modelOf(dialog, "mail-classification").value).toMatch(/^gemini-/);
    expect(switchOf(dialog, "judge").checked).toBe(true);
    expect(switchOf(dialog, "research").checked).toBe(false);
    // The task that was not touched is as before.
    expect(Number(limitOf(dialog, "cv-generation").value)).toBe(defaultAiTaskSettings()["cv-generation"].costLimitUsd);
  });

  it("gives a task the pinned model of its new provider", async () => {
    const dialog = await page(await mount(storage(["gemini"])));
    await change(providerOf(dialog, "reranking"), "gemini");
    expect(modelOf(dialog, "reranking").value).toMatch(/^gemini-/);
  });

  it("never stores a key with the task settings", async () => {
    const store = storage(["anthropic"]);
    const dialog = await page(await mount(store));
    await change(limitOf(dialog, "reranking"), "3");
    expect(store.values.get(AI_TASKS_STORAGE_KEY)).not.toContain(PLACEHOLDER);
  });
});

describe("choices that are not available", () => {
  it("cannot choose a provider the user has not set up, and says why", async () => {
    const store = storage(["anthropic"]);
    const dialog = await page(await mount(store));
    const gemini = optionOf(dialog, "reranking", "gemini");

    expect(gemini.disabled).toBe(true);
    expect(gemini.textContent).toContain(en.setup.dialog.aiTasks.notSetUp("Gemini"));
    expect(optionOf(dialog, "reranking", "anthropic").disabled).toBe(false);

    // Looking at the page saves nothing.
    expect(store.values.has(AI_TASKS_STORAGE_KEY)).toBe(false);
  });

  it("makes a provider choosable once its key is there", async () => {
    const dialog = await page(await mount(storage(["anthropic", "gemini"])));
    expect(optionOf(dialog, "reranking", "gemini").disabled).toBe(false);
    expect(optionOf(dialog, "reranking", "gemini").textContent).toBe("Gemini");
  });

  it("explains a missing capability, whatever keys are set", async () => {
    const dialog = await page(await mount(storage(["anthropic", "gemini", "ollama"])));
    const anthropicEmbedding = optionOf(dialog, "embedding", "anthropic");
    const ollamaResearch = optionOf(dialog, "research", "ollama");

    expect(anthropicEmbedding.disabled).toBe(true);
    expect(anthropicEmbedding.textContent).toContain(en.setup.dialog.aiTasks.lacks("Anthropic", en.setup.dialog.ai.capabilityNames.embeddings));
    expect(ollamaResearch.disabled).toBe(true);
    expect(ollamaResearch.textContent).toContain(en.setup.dialog.aiTasks.lacks("Ollama", en.setup.dialog.ai.capabilityNames.webSearch));
    // The browser model embeds and does nothing else.
    expect(optionOf(dialog, "reranking", "browser").disabled).toBe(true);
    expect(optionOf(dialog, "embedding", "browser").disabled).toBe(false);
  });

  it("does not let a task be switched on while its provider cannot run it, and says why", async () => {
    // The judge is off and set to Gemini, which is not set up.
    const dialog = await page(await mount(storage(["anthropic"])));

    expect(switchOf(dialog, "judge").disabled).toBe(true);
    expect(row(dialog, "judge").querySelector(".ai-task-problem")?.textContent).toContain(en.setup.dialog.aiTasks.notSetUp("Gemini"));
  });

  it("points a task whose key is gone to the setup, and lets it be switched off", async () => {
    // Reranking is on with Anthropic, but no key is set.
    const store = storage();
    const dialog = await page(await mount(store));

    expect(row(dialog, "reranking").querySelector(".ai-task-problem")?.textContent).toContain(en.setup.dialog.aiTasks.notSetUp("Anthropic"));
    expect(switchOf(dialog, "reranking").disabled).toBe(false);
    await toggle(switchOf(dialog, "reranking"), false);
    expect(saved(store).reranking.enabled).toBe(false);
  });

  it("treats Ollama as set up once a key is there, and explains what is missing before", async () => {
    const without = await page(await mount(storage(["anthropic"])));
    expect(optionOf(without, "reranking", "ollama").disabled).toBe(true);
    expect(optionOf(without, "reranking", "ollama").textContent).toContain(en.setup.dialog.aiTasks.notSetUpOllama);

    const withKey = await page(await mount(storage(["anthropic", "ollama"])));
    expect(optionOf(withKey, "reranking", "ollama").disabled).toBe(false);
  });
});

describe("the same-family warning", () => {
  it("appears when judge and explanation share a family and disappears when that changes", async () => {
    const dialog = await page(await mount(storage(["anthropic", "gemini"])));
    expect(warning(dialog).hidden).toBe(true);

    await toggle(switchOf(dialog, "judge"), true);
    expect(warning(dialog).hidden).toBe(true);

    await change(providerOf(dialog, "judge"), "anthropic");
    await vi.waitFor(() => expect(warning(dialog).hidden).toBe(false));
    expect(warning(dialog).textContent).toContain("claude");
    expect(warning(dialog).textContent).toContain(modelOf(dialog, "judge").value);

    await change(providerOf(dialog, "judge"), "gemini");
    await vi.waitFor(() => expect(warning(dialog).hidden).toBe(true));
  });

  it("disappears when the judge is switched off, and when the explanation moves to another family", async () => {
    const dialog = await page(await mount(storage(["anthropic", "gemini"])));
    await change(providerOf(dialog, "judge"), "anthropic");
    await toggle(switchOf(dialog, "judge"), true);
    await vi.waitFor(() => expect(warning(dialog).hidden).toBe(false));

    await change(providerOf(dialog, "explanation"), "gemini");
    await vi.waitFor(() => expect(warning(dialog).hidden).toBe(true));
    await change(providerOf(dialog, "explanation"), "anthropic");
    await vi.waitFor(() => expect(warning(dialog).hidden).toBe(false));
    await toggle(switchOf(dialog, "judge"), false);
    await vi.waitFor(() => expect(warning(dialog).hidden).toBe(true));
  });
});

describe("values that are not accepted", () => {
  it("keeps a model that is not a fixed version out of the settings and says so", async () => {
    const store = storage(["anthropic"]);
    const dialog = await page(await mount(store));
    const before = modelOf(dialog, "reranking").value;

    const field = modelOf(dialog, "reranking");
    field.value = "claude-haiku-latest";
    field.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(row(dialog, "reranking").querySelector(".ai-task-error")?.textContent).toBe(en.setup.dialog.aiTasks.invalidModel.latest));
    await vi.waitFor(() => expect(modelOf(dialog, "reranking").value).toBe(before));
    expect(store.values.has(AI_TASKS_STORAGE_KEY)).toBe(false);
  });

  it.each(["-1", "abc", ""])("keeps the cost limit %j out of the settings and says so", async (typed) => {
    const store = storage(["anthropic"]);
    const dialog = await page(await mount(store));
    const before = limitOf(dialog, "reranking").value;
    // A number field shows no text, so the change event is sent with what a person could have left in it.
    const field = limitOf(dialog, "reranking");
    field.value = typed;
    field.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(row(dialog, "reranking").querySelector(".ai-task-error")?.textContent).toBe(en.setup.dialog.aiTasks.invalidLimit));
    expect(limitOf(dialog, "reranking").value).toBe(before);
    expect(store.values.has(AI_TASKS_STORAGE_KEY)).toBe(false);
  });

  it("accepts a limit of 0", async () => {
    const store = storage(["anthropic"]);
    const dialog = await page(await mount(store));
    await change(limitOf(dialog, "reranking"), "0");
    expect(saved(store).reranking.costLimitUsd).toBe(0);
  });
});

describe("the AI tasks page in German", () => {
  it("shows German texts, and the warning in German", async () => {
    const dialog = await page(await mount(storage(["anthropic", "gemini"]), de), de);

    for (const task of AI_TASK_IDS) expect(row(dialog, task).textContent).toContain(de.setup.dialog.aiTasks.tasks[task]);
    expect(de.setup.dialog.aiTasks.tasks.judge).not.toBe(en.setup.dialog.aiTasks.tasks.judge);
    expect(optionOf(dialog, "embedding", "anthropic").textContent).toContain(de.setup.dialog.aiTasks.lacks("Anthropic", de.setup.dialog.ai.capabilityNames.embeddings));

    await change(providerOf(dialog, "judge"), "anthropic");
    await toggle(switchOf(dialog, "judge"), true);
    await vi.waitFor(() => expect(warning(dialog).hidden).toBe(false));
    expect(warning(dialog).textContent).toBe(de.setup.dialog.aiTasks.familyWarning(modelOf(dialog, "judge").value, modelOf(dialog, "explanation").value, "claude"));
  });

  it("has a German text for everything the English page says", () => {
    const keys = (value: object): string[] => Object.entries(value).flatMap(([name, entry]) => (typeof entry === "object" ? keys(entry).map((inner) => `${name}.${inner}`) : [name]));
    expect(keys(de.setup.dialog.aiTasks.tasks).sort()).toEqual(keys(en.setup.dialog.aiTasks.tasks).sort());
    expect(Object.keys(de.setup.dialog.aiTasks).sort()).toEqual(Object.keys(en.setup.dialog.aiTasks).sort());
    expect(de.setup.dialog.sections.aiTasks).not.toBe(en.setup.dialog.sections.aiTasks);
  });
});

describe("loading the task settings", () => {
  it("falls back to the defaults for anything unreadable or invalid, field by field", () => {
    const defaults = defaultAiTaskSettings();
    expect(loadAiTaskSettings(undefined)).toEqual(defaults);
    expect(loadAiTaskSettings(memoryStorage({ [AI_TASKS_STORAGE_KEY]: "{not json" }))).toEqual(defaults);
    const mixed = loadAiTaskSettings(
      memoryStorage({
        [AI_TASKS_STORAGE_KEY]: JSON.stringify({
          reranking: { provider: "nowhere", model: "  ", enabled: "yes", costLimitUsd: -1 },
          explanation: { provider: "gemini", model: "gemini-3.5-flash", enabled: false, costLimitUsd: 0.75 },
        }),
      }),
    );
    expect(mixed.reranking).toEqual(defaults.reranking);
    expect(mixed.explanation).toEqual({ provider: "gemini", model: "gemini-3.5-flash", enabled: false, costLimitUsd: 0.75 });
    expect(mixed.judge).toEqual(defaults.judge);
  });

  it("does not take a model that is not a fixed version, or one of another provider, from the storage", () => {
    const defaults = defaultAiTaskSettings();
    const loaded = loadAiTaskSettings(
      memoryStorage({
        [AI_TASKS_STORAGE_KEY]: JSON.stringify({
          judge: { provider: "bogus", model: "gpt-latest", enabled: true, costLimitUsd: 1 },
          reranking: { provider: "ollama", model: "qwen3", enabled: true, costLimitUsd: 1 },
          explanation: { provider: "bogus", model: "claude-opus-5-5", enabled: true, costLimitUsd: 1 },
        }),
      }),
    );
    expect(loaded.judge.model).toBe(defaults.judge.model);
    expect(loaded.reranking.model).toBe(suggestedAiModel("reranking", "ollama"));
    // The provider fell back, so the model of the other provider is not kept with it.
    expect(loaded.explanation).toEqual({ ...defaults.explanation, enabled: true, costLimitUsd: 1 });
  });
});

describe("the presets on the AI tasks page", () => {
  const presetButton = (dialog: HTMLElement, preset: string) => dialog.querySelector<HTMLButtonElement>(`.ai-presets button[data-preset="${preset}"]`)!;

  it("offers the four presets, disabled while no provider is set up", async () => {
    const dialog = await page(await mount(storage()));
    expect([...dialog.querySelectorAll(".ai-presets button")].map((item) => item.textContent)).toEqual(["Anthropic only", "Gemini only", "Ollama only", "Several providers"]);
    expect([...dialog.querySelectorAll<HTMLButtonElement>(".ai-presets button")].every((item) => item.disabled)).toBe(true);
    expect(dialog.querySelector(".ai-presets-none")?.textContent).toBe(en.setup.dialog.aiTasks.noProvider);
  });

  it("applies a preset to every task, keeps it across a reload and shows what it switched off and why", async () => {
    const store = storage(["gemini"]);
    let dialog = await page(await mount(store));

    presetButton(dialog, "gemini-only").click();
    await vi.waitFor(() => expect(dialog.querySelector(".ai-preset-applied")).not.toBeNull());
    const gemini = suggestedAiModel("reranking", "gemini");
    expect(providerOf(dialog, "reranking").value).toBe("gemini");
    expect(modelOf(dialog, "reranking").value).toBe(gemini);
    expect(dialog.querySelector(".ai-preset-applied")?.textContent).toContain(en.setup.dialog.aiTasks.presetApplied("Gemini only"));
    expect([...dialog.querySelectorAll(".ai-preset-off li")].map((item) => item.getAttribute("data-task"))).toEqual(["judge"]);
    expect(dialog.querySelector(".ai-preset-off")?.textContent).toContain(en.setup.dialog.aiTasks.secondFamily);
    expect(switchOf(dialog, "judge").checked).toBe(false);
    for (const task of AI_TASK_IDS.filter((id) => id !== "judge")) expect(switchOf(dialog, task).checked).toBe(true);

    dialog = await page(await mount(store));
    expect(saved(store).reranking).toMatchObject({ provider: "gemini", model: gemini, enabled: true });
    expect(dialog.querySelectorAll(".ai-task-problem")).toHaveLength(0);
  });

  it("gives a preset for a provider the user lacks only switched-off tasks, with the reason", async () => {
    const dialog = await page(await mount(storage(["gemini"])));
    presetButton(dialog, "anthropic-only").click();
    await vi.waitFor(() => expect(dialog.querySelector(".ai-preset-applied")).not.toBeNull());
    expect(dialog.querySelector('.ai-preset-off [data-task="reranking"]')?.textContent).toContain("Anthropic was not chosen");
    expect(switchOf(dialog, "reranking").checked).toBe(false);
  });

  it("words the presets and the reasons in German", async () => {
    const dialog = await page(await mount(storage(["anthropic"]), de), de);
    presetButton(dialog, "anthropic-only").click();
    await vi.waitFor(() => expect(dialog.querySelector(".ai-preset-applied")).not.toBeNull());
    expect(presetButton(dialog, "anthropic-only").textContent).toBe("Nur Anthropic");
    expect(dialog.querySelector(".ai-preset-applied")?.textContent).toContain(de.setup.dialog.aiTasks.presetApplied("Nur Anthropic"));
    expect(dialog.querySelector(".ai-preset-off")?.textContent).toContain(de.setup.dialog.aiTasks.secondFamily);
  });

  it("stops showing the result once a task is changed by hand", async () => {
    const dialog = await page(await mount(storage(["anthropic"])));
    presetButton(dialog, "anthropic-only").click();
    await vi.waitFor(() => expect(dialog.querySelector(".ai-preset-applied")).not.toBeNull());
    await change(limitOf(dialog, "reranking"), "3");
    await vi.waitFor(() => expect(dialog.querySelector(".ai-preset-applied")).toBeNull());
  });
});
