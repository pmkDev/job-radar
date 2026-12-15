// @vitest-environment happy-dom
import { explanationStoreOn, fakeAiProvider, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type AiProvider, type ProfileVariant, type StructuredAnswer } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiProviderFactory } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { en } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { markPosting, NO_MARKS } from "../src/marks.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

const leadJob = jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH", url: "https://fakeboard.invalid/b1" });
const analystJob = jobRow({ id: "fakeboard:a1", title: "Data Analyst", company: "Globex Example", url: "https://fakeboard.invalid/a1" });
const otherJob = jobRow({ id: "fakeboard:o1", title: "Office Manager", company: "Initech Example", url: "https://fakeboard.invalid/o1" });
const view: RadarView = { rows: [leadJob, analystJob, otherJob], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 3 }] };
const texts: Record<string, string> = {
  "fakeboard:b1": "Must-haves\nPeople leadership: You have led a team of engineers for at least a year.",
  "fakeboard:a1": "Must-haves\nSpreadsheets: You build reports.",
  "fakeboard:o1": "Not interesting.",
};

const variant = (id: string, label: string): ProfileVariant => ({ id, label, targetRole: `Role ${id}`, rolePresets: [], skillWeights: [], conditions: {}, factIds: ["skill-ts"] });
const profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "batch-view",
  profileVersion: 1,
  master: { positions: [], skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }], languages: [], education: [], certifications: [], contact: [] },
  variants: [variant("lead", "Engineering lead"), variant("platform", "Platform engineering")],
});
const verdict = (score: number) => JSON.stringify({ mustHavesMet: [], mustHavesMissing: ["Something"], niceToHavesMet: [], niceToHavesMissing: [], impression: "A fit.", score });

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

interface Options {
  scores?: number[];
  task?: object;
  loadText?: (id: string) => Promise<string>;
  /** Wraps the provider so that a test can hold an answer back. */
  wrap?: (provider: AiProvider) => AiProvider;
}

async function mount(options: Options = {}) {
  const { scores = [81, 82, 83, 84], task } = options;
  const fake = fakeAiProvider({ structured: scores.map(verdict) });
  const provider = options.wrap ? options.wrap(fake.provider) : fake.provider;
  const factory = vi.fn<AiProviderFactory>(() => provider);
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: "placeholder-ai-key" }),
    ...(task ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ explanation: task }) } : {}),
  });
  const profileStore = profileStoreOn(memoryDocumentStore());
  await profileStore.save(profile);
  const explanationStore = explanationStoreOn(memoryDocumentStore());
  const marks = markPosting(markPosting(NO_MARKS, analystJob, "interesting", "2026-01-01"), leadJob, "interesting", "2026-01-01");
  render(
    <App load={async () => view} messages={en} storage={storage} markStore={memoryMarkStore(marks)} profileStore={profileStore} explanationStore={explanationStore} createAiProvider={factory} loadText={options.loadText ?? (async (id) => texts[id] ?? "")} plugins={[]} />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  const root = container;
  const sidebar = [...root.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.startsWith("Interesting"));
  act(() => sidebar?.click());
  await vi.waitFor(() => expect(root.querySelector(".explanation-batch")).not.toBeNull());
  return { root, fake, explanationStore };
}

const startButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>("button.explain-batch")!;
const summary = (root: HTMLElement) => root.querySelector('[data-part="summary"]')?.textContent ?? "";
const rowOf = (root: HTMLElement, title: string) => [...root.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector(".name")?.textContent === title)!;
const chips = (root: HTMLElement, title: string) => [...rowOf(root, title).querySelectorAll(".fit-score-chip")].map((chip) => chip.textContent);

describe("explaining all interesting postings in one batch", () => {
  it("explains every posting for every variant, shows the scores in the list and keeps the verdicts for the detail page", async () => {
    const { root, fake } = await mount();
    expect(root.querySelectorAll("tbody tr")).toHaveLength(2);
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(summary(root)).toContain("4 explanations made"));
    expect(fake.requests).toHaveLength(4);
    expect(chips(root, "Data Analyst")).toHaveLength(2);
    expect(chips(root, "Fleet Tools Lead")).toHaveLength(2);

    act(() => rowOf(root, "Fleet Tools Lead").click());
    await vi.waitFor(() => expect(root.querySelectorAll(".explanation-result")).toHaveLength(2));
    expect(fake.requests).toHaveLength(4);
  });

  it("does not send pairs again that are already stored", async () => {
    const { root, fake } = await mount();
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(summary(root)).toContain("4 explanations made"));
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(summary(root)).toContain("Nothing was sent"));
    expect(fake.requests).toHaveLength(4);
  });

  it("explains only the ticked postings and only the chosen variants", async () => {
    const { root, fake } = await mount({ scores: [70] });
    act(() => root.querySelector<HTMLInputElement>('input[aria-label="Include Data Analyst in the batch"]')!.click());
    act(() => root.querySelector<HTMLInputElement>('input[data-variant="platform"]')!.click());
    await vi.waitFor(() => expect(startButton(root).textContent).toContain("1 posting"));
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(summary(root)).toContain("1 explanation made"));
    expect(fake.requests).toHaveLength(1);
    expect(chips(root, "Fleet Tools Lead")).toHaveLength(0);
    expect(chips(root, "Data Analyst")).toHaveLength(1);
  });

  it("asks first above the limit and sends nothing when the user declines", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.0001 } });
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).not.toBeNull());
    expect(root.querySelector('[data-part="scope"]')?.textContent).toBe("4 explanations for 2 postings");
    expect(fake.requests).toHaveLength(0);
    act(() => root.querySelector<HTMLButtonElement>('[data-choice="decline"]')!.click());
    expect(fake.requests).toHaveLength(0);
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(root.querySelector('[data-choice="confirm"]')).not.toBeNull());
    act(() => root.querySelector<HTMLButtonElement>('[data-choice="confirm"]')!.click());
    await vi.waitFor(() => expect(summary(root)).toContain("4 explanations made"));
    expect(fake.requests).toHaveLength(4);
  });

  it("lists a posting whose text cannot be loaded and explains the rest", async () => {
    const { root, fake } = await mount({ scores: [90, 91], loadText: async (id) => (id === "fakeboard:a1" ? Promise.reject(new Error("The board did not answer")) : (texts[id] ?? "")) });
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(summary(root)).toContain("2 explanations made, 1 failed"));
    expect(root.querySelector('[data-part="failures"]')?.textContent).toContain("Data Analyst: The board did not answer");
    expect(fake.requests).toHaveLength(2);
  });

  it("shows progress, stops after the current explanation and keeps what was made", async () => {
    const held: { release?: () => void } = {};
    let calls = 0;
    const { root, explanationStore } = await mount({
      wrap: (provider) => ({
        ...provider,
        async generateStructured(request): Promise<StructuredAnswer> {
          calls += 1;
          if (calls === 2) await new Promise<void>((resolve) => (held.release = resolve));
          return provider.generateStructured!(request);
        },
      }),
    });
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(root.querySelector('[data-part="progress"]')?.textContent).toBe("1 of 4 explanations done"));
    act(() => root.querySelector<HTMLButtonElement>("button.stop-batch")!.click());
    held.release?.();
    await vi.waitFor(() => expect(summary(root)).toContain("Stopped: 2 explanations made and kept, 2 not started"));
    expect((await explanationStore.dataset()).explanations).toHaveLength(2);
  });

  it("stops during the planning, and a restart waits for the plan before it", async () => {
    let active = 0;
    let busiest = 0;
    let loads = 0;
    const gate: { release?: () => void } = {};
    const held = new Promise<void>((resolve) => (gate.release = resolve));
    const { root, fake } = await mount({
      scores: [60, 61, 62, 63],
      loadText: async (id) => {
        loads += 1;
        active += 1;
        busiest = Math.max(busiest, active);
        if (loads === 1) await held;
        active -= 1;
        return texts[id] ?? "";
      },
    });
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(loads).toBe(1));
    act(() => root.querySelector<HTMLButtonElement>("button.stop-batch")!.click());
    await vi.waitFor(() => { expect(startButton(root).disabled).toBe(false); });
    act(() => startButton(root).click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(loads).toBe(1);
    gate.release?.();
    await vi.waitFor(() => expect(summary(root)).toContain("4 explanations made"));
    expect(busiest).toBe(1);
    expect(fake.requests).toHaveLength(4);
  });

  it("keeps Stop reachable while the cost confirmation is open, and Stop sends nothing", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.0001 } });
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).not.toBeNull());
    act(() => root.querySelector<HTMLButtonElement>("button.stop-batch")!.click());
    expect(root.querySelector(".explanation-cost")).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it("closes the cost confirmation when the selection changes, so that confirming never runs another selection", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.0001 } });
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).not.toBeNull());
    act(() => root.querySelector<HTMLInputElement>('input[aria-label="Include Data Analyst in the batch"]')!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).toBeNull());
    expect(fake.requests).toHaveLength(0);
  });

  it("counts failures in the summary when every pair failed", async () => {
    const { root } = await mount({
      wrap: (provider) => ({
        ...provider,
        async generateStructured(): Promise<StructuredAnswer> {
          throw new Error("The provider is down");
        },
      }),
    });
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(summary(root)).toBe("Nothing was explained: 4 failed."));
    expect(root.querySelectorAll('[data-part="failures"] li')).toHaveLength(4);
  });

  it("counts failures in the summary when the batch was stopped", async () => {
    const held: { release?: () => void } = {};
    let calls = 0;
    const { root } = await mount({
      wrap: (provider) => ({
        ...provider,
        async generateStructured(request): Promise<StructuredAnswer> {
          calls += 1;
          if (calls === 1) throw new Error("The provider is down");
          if (calls === 2) await new Promise<void>((resolve) => (held.release = resolve));
          return provider.generateStructured!(request);
        },
      }),
    });
    act(() => startButton(root).click());
    await vi.waitFor(() => { expect(held.release).toBeDefined(); });
    act(() => root.querySelector<HTMLButtonElement>("button.stop-batch")!.click());
    held.release?.();
    await vi.waitFor(() => expect(summary(root)).toContain("Stopped: 1 explanation made and kept, 2 not started, 1 failed."));
  });

  it("explains the shown postings when every tick is hidden by the search", async () => {
    const { root, fake } = await mount({ scores: [70, 71] });
    act(() => root.querySelector<HTMLInputElement>('input[aria-label="Include Data Analyst in the batch"]')!.click());
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = "Fleet";
    act(() => {
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(startButton(root).disabled).toBe(false);
    expect(root.querySelector('[data-part="selection"]')?.textContent).toContain("Nothing is ticked");
    act(() => startButton(root).click());
    await vi.waitFor(() => expect(summary(root)).toContain("2 explanations made"));
    expect(fake.requests).toHaveLength(2);
    expect(chips(root, "Fleet Tools Lead")).toHaveLength(2);
  });
});
