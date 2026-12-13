// @vitest-environment happy-dom
import { assessEmployer, fakeAiProvider, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, rememberResearch, researchStoreOn, RISK_PENALTY_CAP, RISK_PENALTY_KEYS, SIZE_CLASSES, type Citation, type WebSearchResult } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { DEFAULT_RISK_WEIGHTS, loadRiskWeights, RISK_WEIGHTS_STORAGE_KEY, withWeight } from "../src/risk-weights-store.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";
import { openSettings } from "./support/settings-dialog.js";

/** The clock of the examples: 2026-12-12, noon. Invented companies and sources only. */
const NOW = Date.UTC(2026, 11, 12, 12);
const DAY = 86_400_000;
const lead = jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH", url: "https://fakeboard.invalid/b1" });
const view: RadarView = { rows: [lead], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }], fetchedAt: NOW - DAY };
const KEY = "name:brightloomexample";
const POSTING_TEXT = "Must-haves\nPeople leadership: You have led a team of engineers for at least a year.";

const source = (slug: string, quote: string): Citation => ({ url: `https://news.example.invalid/${slug}`, title: `Report ${slug}`, quote });
const answer = (label: string, citations: Citation[]): WebSearchResult => ({ text: `Finding: ${label}\nA report says so.`, citations });
/** Size 50 to 250, funding strained, layoffs recent; nothing else found. */
const recorded: WebSearchResult[] = [
  answer("50-250", [source("headcount", "Brightloom Example employs about 180 people.")]),
  answer("strained", [source("funding", "The company is still looking for a new investor.")]),
  answer("recent", [source("layoffs", "Brightloom Example cut 20 positions in spring 2026.")]),
  ...Array.from({ length: 5 }, () => answer("unknown", [])),
];

const profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "risk-weights-tests",
  profileVersion: 1,
  master: { positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }], skills: [], languages: [], education: [], certifications: [], contact: [] },
  variants: [{ id: "lead", label: "Engineering lead", targetRole: "Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead"] }],
});
const verdict = JSON.stringify({
  mustHavesMet: [{ requirement: "People leadership", quote: "led a team of engineers for at least a year", factId: "pos-lead" }],
  mustHavesMissing: [],
  niceToHavesMet: [],
  niceToHavesMissing: [],
  impression: "A close fit.",
  score: 80,
});

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

async function mount(stored: Record<string, string> = {}, messages: Messages = en) {
  const researchStore = researchStoreOn(memoryDocumentStore());
  const { provider } = fakeAiProvider({ searches: recorded });
  const assessment = await assessEmployer(provider, { model: "claude-sonnet-5-5", company: lead.company, history: [], now: () => NOW - DAY });
  await rememberResearch(researchStore, KEY, assessment);
  const profileStore = profileStoreOn(memoryDocumentStore());
  await profileStore.save(profile);
  const fake = fakeAiProvider({ structured: [verdict] });
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: "placeholder-ai-key" }),
    ...stored,
  });
  render(
    <App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} profileStore={profileStore} researchStore={researchStore} createAiProvider={() => fake.provider} loadText={async () => POSTING_TEXT} plugins={[]} now={() => NOW} />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return { root: container, storage, fake };
}

const input = (dialog: HTMLElement, size: string, key: string) => dialog.querySelector<HTMLInputElement>(`[data-cell="${size}.${key}"]`)!;
/** Types a weight and commits it, as leaving the field does. */
async function enter(field: HTMLInputElement, value: string) {
  field.value = value;
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
}
const figure = (root: HTMLElement, name: string) => root.querySelector(`.risk-figure[data-figure="${name}"]`)?.textContent;
const closeDialog = () => void act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

describe("the weight table in the settings", () => {
  it("lists every finding, dispute kinds included, by size class, with the default beside each value", async () => {
    const { root } = await mount();
    const dialog = await openSettings(root, "riskWeights");
    const table = dialog.querySelector<HTMLTableElement>("table.risk-weights-table")!;

    expect([...table.querySelectorAll("thead th")].map((cell) => cell.textContent)).toEqual(["Finding", "under 50 employees", "50 to 250 employees", "250 to 1000 employees", "over 1000 employees"]);
    expect([...table.querySelectorAll("tbody th")].map((cell) => cell.textContent)).toEqual([
      "Open positions shrinking",
      "Funding strained",
      "Legal dispute with customers",
      "Legal dispute with employees",
      "Legal dispute with competitors",
      "Legal dispute with authorities",
      "Recent layoffs",
      "Low employer rating",
    ]);
    expect(RISK_PENALTY_KEYS).toHaveLength(8);
    for (const size of SIZE_CLASSES) {
      for (const key of RISK_PENALTY_KEYS) {
        const points = DEFAULT_RISK_WEIGHTS.find((row) => row.size === size)!.weights[key];
        expect(input(dialog, size, key).value).toBe(String(points));
        expect(input(dialog, size, key).closest("td")?.textContent).toContain(`default ${points}`);
      }
    }
    expect(input(dialog, "50-250", "legal.customers").getAttribute("aria-label")).toBe("Legal dispute with customers, 50 to 250 employees");
    expect(dialog.textContent).toContain(`Cap: ${RISK_PENALTY_CAP} %`);
    expect(dialog.querySelector<HTMLButtonElement>('[data-action="reset-risk-weights"]')?.disabled).toBe(true);
  });

  it("is a section of the German page with German texts as well", async () => {
    const { root } = await mount({}, de);
    const dialog = await openSettings(root, "riskWeights", de);
    expect(dialog.querySelector("table")?.getAttribute("aria-label")).toBe("Risiko-Gewichte nach Firmengröße");
    expect(input(dialog, "under-50", "legal.employees").closest("td")?.textContent).toContain("Standard 12");
  });

  it("stores an edited weight at once, and shows that it is saved and can be reset", async () => {
    const { root, storage } = await mount();
    const dialog = await openSettings(root, "riskWeights");
    await enter(input(dialog, "under-50", "legal.customers"), "25");

    expect(loadRiskWeights(storage).table).toEqual(withWeight(DEFAULT_RISK_WEIGHTS, "under-50", "legal.customers", 25));
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe("Weight saved.");
    expect(dialog.querySelector<HTMLButtonElement>('[data-action="reset-risk-weights"]')?.disabled).toBe(false);
    // The default stays visible beside the edited value.
    expect(input(dialog, "under-50", "legal.customers").closest("td")?.textContent).toContain("default 10");
  });

  it("rejects a negative, fractional, too large or non-numeric weight with a message, and saves nothing", async () => {
    const { root, storage } = await mount();
    const dialog = await openSettings(root, "riskWeights");
    const cases: [string, string, string][] = [
      ["-4", "negative", "A weight cannot be negative."],
      ["abc", "not-a-number", "That is not a number. Enter a whole number of points."],
      ["", "not-a-number", "That is not a number. Enter a whole number of points."],
      ["2.5", "fraction", "A weight is a whole number of points."],
      ["31", "too-large", "A weight cannot be more than 30, the cap of the penalty."],
      ["9999", "too-large", "A weight cannot be more than 30, the cap of the penalty."],
    ];
    for (const [typed, code, message] of cases) {
      const field = input(dialog, "50-250", "rating.low");
      await enter(field, typed);
      const problem = dialog.querySelector('.problem[role="alert"]');
      expect(problem?.getAttribute("data-problem")).toBe(code);
      expect(problem?.textContent).toBe(message);
      // The field shows the stored weight again, not the rejected text.
      expect(input(dialog, "50-250", "rating.low").value).toBe("5");
      expect(storage.values.has(RISK_WEIGHTS_STORAGE_KEY)).toBe(false);
    }
    // A valid value clears the message.
    await enter(input(dialog, "50-250", "rating.low"), "7");
    expect(dialog.querySelector(".problem")).toBeNull();
    expect(loadRiskWeights(storage).table.find((row) => row.size === "50-250")?.weights["rating.low"]).toBe(7);
  });

  it("resets the table to the defaults", async () => {
    const { root, storage } = await mount();
    const dialog = await openSettings(root, "riskWeights");
    await enter(input(dialog, "over-1000", "funding.strained"), "20");
    await enter(input(dialog, "50-250", "layoffs.recent"), "0");
    expect(isEdited(storage)).toBe(true);

    dialog.querySelector<HTMLButtonElement>('[data-action="reset-risk-weights"]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(loadRiskWeights(storage).table).toEqual(DEFAULT_RISK_WEIGHTS);
    expect(input(dialog, "over-1000", "funding.strained").value).toBe("6");
    expect(input(dialog, "50-250", "layoffs.recent").value).toBe("10");
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe("The weights are back at their defaults.");
    expect(dialog.querySelector<HTMLButtonElement>('[data-action="reset-risk-weights"]')?.disabled).toBe(true);
  });

  it("starts from the defaults and says so when the stored table cannot be read, and a reset replaces it", async () => {
    const { root, storage } = await mount({ [RISK_WEIGHTS_STORAGE_KEY]: "{not json" });
    const dialog = await openSettings(root, "riskWeights");
    expect(dialog.querySelector('[data-risk-weights-state="unreadable"]')?.textContent).toContain("not valid JSON");
    expect(input(dialog, "50-250", "funding.strained").value).toBe("12");

    dialog.querySelector<HTMLButtonElement>('[data-action="reset-risk-weights"]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dialog.querySelector('[data-risk-weights-state="unreadable"]')).toBeNull();
    expect(loadRiskWeights(storage)).toEqual({ table: DEFAULT_RISK_WEIGHTS });
  });
});

const isEdited = (storage: ReturnType<typeof memoryStorage>) => JSON.stringify(loadRiskWeights(storage).table) !== JSON.stringify(DEFAULT_RISK_WEIGHTS);

describe("an edited weight on a cached research result", () => {
  it("changes penalty and total of the open explanation without a request to the provider, and a reset restores them", async () => {
    const { root, fake } = await mount();
    act(() => root.querySelector<HTMLElement>("tbody tr")!.click());
    await vi.waitFor(() => expect(root.querySelector(".research-signals")).not.toBeNull());
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>("button.explain-fit")?.disabled).toBe(false));
    act(() => root.querySelector<HTMLElement>("button.explain-fit")?.click());
    await vi.waitFor(() => expect(root.querySelector(".risk")).not.toBeNull());
    // 50 to 250 employees: funding.strained 12 + layoffs.recent 10, from fit 80.
    expect(figure(root, "penalty")).toBe("Risk penalty22 %");
    expect(figure(root, "total")).toBe("Total score62");
    const requests = fake.requests.length;

    const dialog = await openSettings(root, "riskWeights");
    await enter(input(dialog, "50-250", "funding.strained"), "0");
    expect(figure(root, "penalty")).toBe("Risk penalty10 %");
    expect(figure(root, "total")).toBe("Total score72");
    expect(root.querySelector(".risk-signals")?.textContent).toContain("Funding and finances");

    // The extreme table: every weight at the cap, and the penalty still stops at the cap.
    for (const key of RISK_PENALTY_KEYS) await enter(input(dialog, "50-250", key), String(RISK_PENALTY_CAP));
    expect(figure(root, "penalty")).toBe("Risk penalty30 %");
    expect(figure(root, "total")).toBe("Total score56");
    expect(root.querySelector(".risk")?.textContent).toContain("capped at 30 %");

    dialog.querySelector<HTMLButtonElement>('[data-action="reset-risk-weights"]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(figure(root, "penalty")).toBe("Risk penalty22 %");
    expect(figure(root, "total")).toBe("Total score62");
    expect(fake.requests).toHaveLength(requests);
    closeDialog();
  });
});
