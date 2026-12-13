// @vitest-environment happy-dom
import { render } from "preact";
import { defaultAiTaskSettings } from "@job-radar/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiKeyTester } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY, loadAiTaskSettings, MAX_COST_LIMIT_USD, parseCostLimit } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { OLLAMA_SETUP_STORAGE_KEY } from "../src/ollama-set-up-flag.js";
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

function storage(providers: readonly ("anthropic" | "gemini" | "ollama")[] = [], extra: Record<string, string> = {}): KeyValueStore & { values: Map<string, string> } {
  const keys = Object.fromEntries(providers.map((provider) => [AI_KEY_VARS[provider], PLACEHOLDER]));
  return memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify(keys),
    ...extra,
  });
}

async function mount(store: KeyValueStore, messages: Messages = en, testAiKey: AiKeyTester = async () => ({ result: "failed", reason: "other" as const })): Promise<HTMLElement> {
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(<App load={async () => radarView(plugins, { jobs: [], sources: [] })} messages={messages} storage={store} markStore={memoryMarkStore()} plugins={plugins} testAiKey={testAiKey} />, container);
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const row = (dialog: HTMLElement, task: string) => dialog.querySelector<HTMLElement>(`.ai-task[data-task="${task}"]`)!;
const providerOf = (dialog: HTMLElement, task: string) => row(dialog, task).querySelector<HTMLSelectElement>("select")!;
const ollamaOption = (dialog: HTMLElement, task: string) => providerOf(dialog, task).querySelector<HTMLOptionElement>('option[value="ollama"]')!;
const goTo = async (dialog: HTMLElement, section: "ai" | "aiTasks", messages: Messages = en) => {
  [...dialog.querySelectorAll<HTMLButtonElement>("nav button")].find((item) => item.textContent === messages.setup.dialog.sections[section])!.click();
  await vi.waitFor(() => expect(dialog.querySelector(`[data-section="${section}"]`)).not.toBeNull());
};
const buttonOf = (dialog: HTMLElement, label: string) => [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === label)!;

describe("Ollama after a reload", () => {
  it("stays set up once a key test worked, and so does a task that uses it", async () => {
    const store = storage(["anthropic"]);
    const dialog = await openSettings(await mount(store, en, async () => ({ result: "working" })), "ai");
    const ollama = dialog.querySelector<HTMLElement>('.ai-provider[data-provider="ollama"]')!;
    buttonOf(ollama, en.setup.dialog.ai.test).click();
    await vi.waitFor(() => expect(store.values.get(OLLAMA_SETUP_STORAGE_KEY)).toBe("1"));
    // The flag holds no key and no address.
    expect(store.values.get(OLLAMA_SETUP_STORAGE_KEY)).not.toContain(PLACEHOLDER);

    const after = await openSettings(await mount(store), "aiTasks");
    expect(ollamaOption(after, "reranking").disabled).toBe(false);
    expect(row(after, "reranking").querySelector(".ai-task-problem")).toBeNull();
  });

  it("is not set up by a failed test or a fresh browser", async () => {
    const dialog = await openSettings(await mount(storage(["anthropic"])), "aiTasks");
    expect(ollamaOption(dialog, "reranking").disabled).toBe(true);
  });

  it("keeps an enabled Ollama task free of the warning after a reload", async () => {
    const tasks = defaultAiTaskSettings();
    const saved = { ...tasks, reranking: { ...tasks.reranking, provider: "ollama", model: "qwen3:14b", enabled: true } };
    const dialog = await openSettings(await mount(storage([], { [AI_TASKS_STORAGE_KEY]: JSON.stringify(saved), [OLLAMA_SETUP_STORAGE_KEY]: "1" })), "aiTasks");
    expect(row(dialog, "reranking").querySelector(".ai-task-problem")).toBeNull();
    expect(row(dialog, "reranking").getAttribute("data-enabled")).toBe("true");
  });
});

describe("removing a key", () => {
  it("switches the tasks of that provider off, and the row says why", async () => {
    const store = storage(["anthropic"]);
    const dialog = await openSettings(await mount(store), "ai");
    expect(loadAiTaskSettings(store).reranking).toMatchObject({ provider: "anthropic", enabled: true });

    buttonOf(dialog, en.setup.dialog.ai.remove).click();
    await goTo(dialog, "aiTasks");

    await vi.waitFor(() => expect(row(dialog, "reranking").getAttribute("data-enabled")).toBe("false"));
    expect(row(dialog, "reranking").querySelector(".ai-task-problem")?.textContent).toContain(en.setup.dialog.aiTasks.notSetUp("Anthropic"));
    expect(JSON.parse(store.values.get(AI_TASKS_STORAGE_KEY)!).reranking.enabled).toBe(false);
  });
});

describe("the notice that settings were not saved", () => {
  it.each([
    ["English", en],
    ["German", de],
  ])("is worded in %s, reason included", async (_name, messages) => {
    const store = storage(["anthropic"]);
    const dialog = await openSettings(await mount(store, messages), "aiTasks", messages);
    store.setItem = () => {
      throw new Error("full");
    };
    const box = row(dialog, "reranking").querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = false;
    box.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(dialog.querySelector(".problem")?.textContent).toBe(messages.setup.settings.notSaved(messages.setup.settings.storageUnavailable)));
    if (messages === de) expect(dialog.querySelector(".problem")?.textContent).toContain("Browser-Speicher");
  });
});

describe("the cost limit", () => {
  it.each([
    ["0", 0],
    ["2.5", 2.5],
    [" 10 ", 10],
    [".5", 0.5],
    [String(MAX_COST_LIMIT_USD), MAX_COST_LIMIT_USD],
  ])("takes %j as %d", (text, limit) => expect(parseCostLimit(text)).toBe(limit));

  it.each(["", "0x10", "1e3", "1e999", "Infinity", "-1", "+1", "1,5", "1_0", String(MAX_COST_LIMIT_USD + 1), "9".repeat(400)])("refuses %j", (text) =>
    expect(parseCostLimit(text)).toBeUndefined(),
  );

  it("keeps a stored limit above the bound out of the settings", () => {
    const stored = JSON.stringify({ reranking: { provider: "anthropic", model: defaultAiTaskSettings().reranking.model, enabled: true, costLimitUsd: MAX_COST_LIMIT_USD * 2 } });
    expect(loadAiTaskSettings(memoryStorage({ [AI_TASKS_STORAGE_KEY]: stored })).reranking.costLimitUsd).toBe(defaultAiTaskSettings().reranking.costLimitUsd);
  });
});

describe("a stored provider that cannot serve its task", () => {
  it("falls back to the whole default setting, not just the model", () => {
    const defaults = defaultAiTaskSettings();
    // The page's own model only embeds; for a chat task it is not taken.
    const loaded = loadAiTaskSettings(memoryStorage({ [AI_TASKS_STORAGE_KEY]: JSON.stringify({ explanation: { provider: "browser", model: "some-model", enabled: true, costLimitUsd: 3 } }) }));
    expect(loaded.explanation).toEqual(defaults.explanation);
  });
});
