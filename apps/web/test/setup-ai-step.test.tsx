// @vitest-environment happy-dom
import { AI_TASK_IDS, type SourcePlugin } from "@job-radar/core";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiKeyTester } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY, loadAiTaskSettings } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { radarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

/** Obviously not a key. */
const PLACEHOLDER = "placeholder-ai-key";
const plugins: SourcePlugin[] = [fakeBoard("fakeboard", "Fake Board")];

let container: HTMLElement | undefined;

function freshStorage(): KeyValueStore & { values: Map<string, string> } {
  return memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) });
}

async function mount(storage: KeyValueStore, options: { testAiKey?: AiKeyTester | null; messages?: Messages } = {}): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  const testAiKey = options.testAiKey === undefined ? async () => ({ result: "working" as const }) : options.testAiKey;
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={options.messages ?? en}
      storage={storage}
      markStore={memoryMarkStore()}
      plugins={plugins}
      {...(testAiKey ? { testAiKey } : {})}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("section.setup")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

function button(root: HTMLElement, text: string): HTMLButtonElement {
  const buttons = [...root.querySelectorAll("button")];
  const found = buttons.find((item) => item.textContent?.trim() === text) ?? buttons.find((item) => item.textContent?.trim().startsWith(text));
  if (!found) throw new Error(`No button ${text}`);
  return found;
}

const tick = (root: HTMLElement, provider: string) => root.querySelector<HTMLInputElement>(`[data-provider="${provider}"] input`)!.click();

async function enterKey(root: HTMLElement, value: string): Promise<void> {
  const input = root.querySelector<HTMLInputElement>('.setup-ai input[type="password"]')!;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('.setup-ai input[type="password"]')?.value).toBe(value));
  root.querySelector(".setup-ai")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

async function toAiStep(root: HTMLElement): Promise<void> {
  button(root, en.setup.assistant.next).click();
  await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="choose"]')).not.toBeNull());
}

describe("the AI providers step of the setup assistant", () => {
  it("a user with one provider sees what was switched off and why, and ends with every task configured", async () => {
    const storage = freshStorage();
    const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
    const root = await mount(storage, { testAiKey });
    await toAiStep(root);

    tick(root, "anthropic");
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    await enterKey(root, PLACEHOLDER);

    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());
    expect(testAiKey).toHaveBeenCalledWith("anthropic", PLACEHOLDER);
    // The judge is switched off, with the reason; the other tasks are on.
    expect([...root.querySelectorAll(".ai-preset-off li")].map((item) => item.getAttribute("data-task"))).toEqual(["judge"]);
    expect(root.querySelector(".ai-preset-off")?.textContent).toContain(en.setup.dialog.aiTasks.secondFamily);
    expect([...root.querySelectorAll(".ai-preset-tasks li")].map((item) => item.getAttribute("data-task"))).toEqual(AI_TASK_IDS.filter((task) => task !== "judge"));
    expect(root.querySelector('.ai-presets [aria-pressed="true"]')?.textContent).toBe("Anthropic only");

    button(root, en.setup.assistant.ai.apply).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.companiesTitle));
    button(root, en.setup.assistant.companiesSkip).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.ai.summaryKeys([], ["Anthropic"])));
    expect(root.querySelector(".setup-summary")?.textContent).toContain('Preset "Anthropic only": 8 tasks on, 1 off.');
    button(root, en.setup.assistant.done).click();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());

    // Every task has a setting, and the AI tasks page shows no problem for any of them.
    const saved = loadAiTaskSettings(storage);
    expect(Object.keys(saved).sort()).toEqual([...AI_TASK_IDS].sort());
    expect(saved.judge.enabled).toBe(false);
    for (const task of AI_TASK_IDS.filter((id) => id !== "judge")) expect(saved[task].enabled).toBe(true);
    const dialog = await openSettings(root, "aiTasks");
    expect(dialog.querySelectorAll(".ai-task-problem")).toHaveLength(0);
  });

  it("keeps the key for this visit only: nothing of it reaches the browser storage", async () => {
    const storage = freshStorage();
    const root = await mount(storage);
    await toAiStep(root);
    tick(root, "gemini");
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    await enterKey(root, PLACEHOLDER);
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());
    button(root, en.setup.assistant.ai.apply).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.companiesTitle));
    button(root, en.setup.assistant.companiesSkip).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.done));
    button(root, en.setup.assistant.done).click();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());

    expect([...storage.values.values()].join("\n")).not.toContain(PLACEHOLDER);
    expect(storage.values.get(KEYS_STORAGE_KEY) ?? "{}").toBe("{}");
    expect(root.textContent).not.toContain(PLACEHOLDER);
    // The key is still in use in this visit: the AI keys section shows it as saved, and the page can test it.
    const dialog = await openSettings(root, "ai");
    expect(dialog.querySelector('[data-provider="gemini"] .tag')?.getAttribute("data-state")).toBe("saved");
    expect(dialog.querySelector<HTMLInputElement>('[data-provider="gemini"] input[type="checkbox"]')?.checked).toBe(false);
  });

  it("can be skipped, leaves the task settings as they were and says so in the summary", async () => {
    const storage = freshStorage();
    const root = await mount(storage);
    await toAiStep(root);
    button(root, en.setup.assistant.ai.skipStep).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.companiesTitle));
    button(root, en.setup.assistant.companiesSkip).click();
    await vi.waitFor(() => expect(root.querySelector(".setup-summary")?.textContent).toContain(en.setup.assistant.ai.summarySkipped));
    button(root, en.setup.assistant.done).click();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());
    expect(storage.values.has(AI_TASKS_STORAGE_KEY)).toBe(false);
  });

  it("asks to tick a provider, and shows the failed test with a way to go on", async () => {
    const root = await mount(freshStorage(), { testAiKey: async () => ({ result: "failed", reason: "rejected" }) });
    await toAiStep(root);
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector(".setup-ai .problem")?.textContent).toBe(en.setup.assistant.ai.chooseOne));

    tick(root, "anthropic");
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    await enterKey(root, PLACEHOLDER);
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="failed"]')).not.toBeNull());
    expect(root.querySelector(".setup-ai .problem")?.textContent).toContain(en.setup.dialog.ai.testFailed.rejected);
    expect(root.textContent).not.toContain(PLACEHOLDER);
    button(root, en.setup.assistant.ai.keepAnyway).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());
  });

  it("never shows or sends a key typed for one provider to the next provider", async () => {
    const testAiKey = vi.fn<AiKeyTester>(async () => ({ result: "working" }));
    const root = await mount(freshStorage(), { testAiKey });
    await toAiStep(root);
    tick(root, "anthropic");
    tick(root, "gemini");
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    expect(root.querySelector(".setup-ai h3")?.textContent).toContain("Anthropic");

    // A key is typed for the first provider, then the provider is skipped without testing it.
    const input = root.querySelector<HTMLInputElement>('.setup-ai input[type="password"]')!;
    input.value = PLACEHOLDER;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('.setup-ai input[type="password"]')?.value).toBe(PLACEHOLDER));
    button(root, en.setup.assistant.ai.skip).click();
    await vi.waitFor(() => expect(root.querySelector(".setup-ai h3")?.textContent).toContain("Gemini"));

    expect(root.querySelector<HTMLInputElement>('.setup-ai input[type="password"]')?.value).toBe("");
    root.querySelector(".setup-ai")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    expect(testAiKey).not.toHaveBeenCalled();
  });

  it("lists only the providers that are set up in the summary", async () => {
    const root = await mount(freshStorage());
    await toAiStep(root);
    tick(root, "anthropic");
    tick(root, "gemini");
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    await enterKey(root, PLACEHOLDER);
    await vi.waitFor(() => expect(root.querySelector(".setup-ai h3")?.textContent).toContain("Gemini"));
    button(root, en.setup.assistant.ai.skip).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());
    button(root, en.setup.assistant.ai.apply).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.companiesTitle));
    button(root, en.setup.assistant.companiesSkip).click();
    await vi.waitFor(() => expect(root.querySelector(".setup-summary")).not.toBeNull());
    const summary = root.querySelector(".setup-summary")?.textContent ?? "";
    expect(summary).toContain("AI providers: Anthropic.");
    expect(summary).not.toContain("Gemini");
  });

  it("says that a remembered key is stored in this browser", async () => {
    const storage = freshStorage();
    storage.setItem(KEYS_STORAGE_KEY, JSON.stringify({ JOB_RADAR_ANTHROPIC_API_KEY: "placeholder-old-key" }));
    const root = await mount(storage);
    await toAiStep(root);
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    await enterKey(root, PLACEHOLDER);
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());
    button(root, en.setup.assistant.ai.apply).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.companiesTitle));
    button(root, en.setup.assistant.companiesSkip).click();
    await vi.waitFor(() => expect(root.querySelector(".setup-summary")).not.toBeNull());
    const summary = root.querySelector(".setup-summary")?.textContent ?? "";
    expect(summary).toContain(en.setup.assistant.ai.summaryKeys([en.setup.dialog.ai.providers.anthropic], []));
    expect(summary).not.toContain("this visit only");
    button(root, en.setup.assistant.done).click();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());
    expect(storage.values.get(KEYS_STORAGE_KEY)).toContain(PLACEHOLDER);
  });

  it("asks before a preset replaces task settings the user changed", async () => {
    const storage = freshStorage();
    const tuned = loadAiTaskSettings(storage);
    storage.setItem(AI_TASKS_STORAGE_KEY, JSON.stringify({ ...tuned, explanation: { ...tuned.explanation, costLimitUsd: 7 } }));
    const root = await mount(storage);
    await toAiStep(root);
    tick(root, "anthropic");
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    await enterKey(root, PLACEHOLDER);
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());

    button(root, en.setup.assistant.ai.apply).click();
    await vi.waitFor(() => expect(root.querySelector(".setup-ai .ai-replace-ask")).not.toBeNull());
    expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull();
    button(root, en.setup.assistant.ai.keepTasks).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.companiesTitle));
    button(root, en.setup.assistant.companiesSkip).click();
    await vi.waitFor(() => expect(root.querySelector(".setup-summary")?.textContent).toContain(en.setup.assistant.ai.summaryKept(["Anthropic"])));
    button(root, en.setup.assistant.done).click();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());
    expect(loadAiTaskSettings(storage).explanation.costLimitUsd).toBe(7);
  });

  it("replaces changed task settings when the user agrees, and does not ask when they are the defaults", async () => {
    const storage = freshStorage();
    const tuned = loadAiTaskSettings(storage);
    storage.setItem(AI_TASKS_STORAGE_KEY, JSON.stringify({ ...tuned, explanation: { ...tuned.explanation, costLimitUsd: 7 } }));
    const root = await mount(storage);
    await toAiStep(root);
    tick(root, "anthropic");
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    await enterKey(root, PLACEHOLDER);
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());
    button(root, en.setup.assistant.ai.apply).click();
    await vi.waitFor(() => expect(root.querySelector(".setup-ai .ai-replace-ask")).not.toBeNull());
    button(root, en.setup.assistant.ai.replaceTasks).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.companiesTitle));
    button(root, en.setup.assistant.companiesSkip).click();
    await vi.waitFor(() => expect(root.querySelector(".setup-summary")).not.toBeNull());
    button(root, en.setup.assistant.done).click();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());
    expect(loadAiTaskSettings(storage).explanation.costLimitUsd).not.toBe(7);
  });

  it("offers Ollama without a key and switches off what it cannot do", async () => {
    const root = await mount(freshStorage());
    await toAiStep(root);
    tick(root, "ollama");
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());
    expect([...root.querySelectorAll(".ai-preset-off li")].map((item) => item.getAttribute("data-task")).sort()).toEqual(["judge", "research"]);
    expect(root.querySelector('.ai-preset-off [data-task="research"]')?.textContent).toContain("has no web search");
  });

  it("lets the user pick another preset before applying it", async () => {
    const root = await mount(freshStorage());
    await toAiStep(root);
    tick(root, "ollama");
    button(root, en.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());
    button(root, "Anthropic only").click();
    await vi.waitFor(() => expect(root.querySelector('.ai-presets [aria-pressed="true"]')?.textContent).toBe("Anthropic only"));
    // Everything is off: Anthropic was not chosen.
    expect(root.querySelector('.ai-preset-off [data-task="reranking"]')?.textContent).toContain("Anthropic was not chosen");
  });

  it("is in German", async () => {
    const root = await mount(freshStorage(), { messages: de });
    button(root, de.setup.assistant.next).click();
    await vi.waitFor(() => expect(root.textContent).toContain(de.setup.assistant.ai.title));
    tick(root, "anthropic");
    button(root, de.setup.assistant.ai.next).click();
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="key"]')).not.toBeNull());
    expect(root.textContent).toContain(de.setup.assistant.ai.keyHint);
    await enterKey(root, PLACEHOLDER);
    await vi.waitFor(() => expect(root.querySelector('.setup-ai[data-phase="preset"]')).not.toBeNull());
    expect(root.querySelector(".ai-preset-off")?.textContent).toContain(de.setup.dialog.aiTasks.secondFamily);
    expect(root.querySelector(".ai-presets")?.textContent).toContain("Nur Anthropic");
  });

  it("is not part of the assistant where keys cannot be tested", async () => {
    const root = await mount(freshStorage(), { testAiKey: null });
    button(root, en.setup.assistant.next).click();
    await vi.waitFor(() => expect(root.textContent).toContain(en.setup.assistant.companiesTitle));
    expect(root.querySelector(".setup-ai")).toBeNull();
  });
});
