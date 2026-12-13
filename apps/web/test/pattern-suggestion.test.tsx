// @vitest-environment happy-dom
import { applicationFor, applicationStoreOn, fakeAiProvider, memoryDocumentStore, withEventAdded, type AiProvider, type Application, type ApplicationStore, type DemotionPattern } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiProviderFactory } from "../src/ai-keys.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { DEMOTION_PATTERNS_STORAGE_KEY } from "../src/demotion-pattern-store.js";
import { IGNORED_SUGGESTIONS_STORAGE_KEY } from "../src/ignored-suggestion-store.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

const view: RadarView = { rows: [jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead" })], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }] };
const PLACEHOLDER = "placeholder-ai-key";

/** An invented rejected application: placeholder company and title, a text of its own. */
function rejected(id: string, title: string, text: string, appliedOn: string): Application {
  const base = applicationFor({ snapshot: { id, sourceId: "fakeboard", source: "Fake Board", company: `Company ${id}`, title, locations: [], workModel: "unknown", remote: false }, text, appliedOn });
  return withEventAdded(base, { kind: "rejection", on: "2026-11-01" });
}

const FOUR = [
  rejected("r1", "Head of Platform", "You have led teams of 20+ people for many years.", "2026-10-01"),
  rejected("r2", "Director of Engineering", "Proven people management of several teams.", "2026-10-02"),
  rejected("r3", "Backend Engineer", "Kotlin and Spring.", "2026-10-03"),
  rejected("r4", "Founding Engineer", "Founder mindset, equity instead of salary.", "2026-10-04"),
];

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const answer = (themes: object[]) => JSON.stringify({ themes });
const withPattern = (patterns: string[], label = "People management") => answer([{ title: "People management", summary: "The postings ask for leading large teams.", applications: ["A3", "A4"], suggestedLabel: label, suggestedPatterns: patterns }]);

async function openLog(answers: readonly string[], storedPatterns?: DemotionPattern[], messages: Messages = en, storedIgnored?: string[]) {
  const fake = fakeAiProvider({ structured: answers });
  const factory = vi.fn<AiProviderFactory>((): AiProvider => fake.provider);
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, markView: "all", filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: PLACEHOLDER }),
    ...(storedPatterns ? { [DEMOTION_PATTERNS_STORAGE_KEY]: JSON.stringify(storedPatterns) } : {}),
    ...(storedIgnored ? { [IGNORED_SUGGESTIONS_STORAGE_KEY]: JSON.stringify(storedIgnored) } : {}),
  });
  const applicationStore: ApplicationStore = applicationStoreOn(memoryDocumentStore());
  for (const application of FOUR) await applicationStore.create(application);
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} applicationStore={applicationStore} createAiProvider={factory} plugins={[]} now={() => Date.UTC(2026, 11, 20, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  await act(() => container?.querySelector<HTMLButtonElement>('button[data-nav="applications"]')?.click());
  await vi.waitFor(() => expect(container?.querySelector(".application-log")).not.toBeNull());
  return { root: container, storage, fake };
}

const part = (root: HTMLElement, name: string) => root.querySelector<HTMLElement>(`.rejection-summary [data-part="${name}"]`);
const choice = (root: HTMLElement, name: string) => root.querySelector<HTMLButtonElement>(`.rejection-summary [data-choice="${name}"]`);
async function summarise(root: HTMLElement) {
  await act(() => part(root, "summarise")?.click());
  await act(() => choice(root, "confirm")?.click());
  await vi.waitFor(() => expect(part(root, "result")).not.toBeNull());
}
const stored = (storage: { values: Map<string, string> }) => JSON.parse(storage.values.get(DEMOTION_PATTERNS_STORAGE_KEY) ?? "[]") as DemotionPattern[];

describe("suggested patterns from the rejection summary", () => {
  it("shows a suggestion with its evidence as inactive and stores nothing", async () => {
    const { root, storage } = await openLog([withPattern(["people management"])]);
    await summarise(root);
    const block = part(root, "suggestion");
    expect(block?.getAttribute("data-state")).toBe("inactive");
    expect(block?.textContent).toContain("People management");
    expect(block?.textContent).toContain("people management");
    expect(block?.textContent).toContain(en.rejectionSummary.suggestion.evidence(2));
    expect(part(root, "suggestion-inactive")?.textContent).toBe(en.rejectionSummary.suggestion.inactive);
    // No effect until accepted: no pattern list exists.
    expect(storage.values.has(DEMOTION_PATTERNS_STORAGE_KEY)).toBe(false);
    expect(storage.values.has(IGNORED_SUGGESTIONS_STORAGE_KEY)).toBe(false);
  });

  it("adds an accepted suggestion to the list, switched on", async () => {
    const existing: DemotionPattern[] = [{ id: "on-call", label: "On call", patterns: ["on call"], weight: 5, enabled: false }];
    const { root, storage } = await openLog([withPattern(["people management"])], existing);
    await summarise(root);
    await act(() => choice(root, "accept-suggestion")?.click());
    expect(stored(storage)).toEqual([...existing, { id: "people-management", label: "People management", patterns: ["people management"], weight: 10, enabled: true }]);
    expect(part(root, "suggestion-outcome")?.textContent).toBe(en.rejectionSummary.suggestion.accepted("People management"));
    expect(choice(root, "accept-suggestion")).toBeNull();
  });

  it("shows an invalid suggested pattern as unusable and cannot accept it", async () => {
    const { root, storage } = await openLog([withPattern(["(oops", "people management"])]);
    await summarise(root);
    expect(part(root, "suggestion")?.getAttribute("data-usable")).toBe("false");
    expect(part(root, "suggestion-unusable")?.textContent).toContain("(oops");
    expect(part(root, "suggestion-unusable")?.textContent).toContain(en.rejectionSummary.suggestion.reasons.invalid);
    expect(choice(root, "accept-suggestion")?.disabled).toBe(true);
    await act(() => choice(root, "accept-suggestion")?.click());
    expect(storage.values.has(DEMOTION_PATTERNS_STORAGE_KEY)).toBe(false);
  });

  it("keeps an ignored suggestion ignored after a new summary and after a restart", async () => {
    const { root, storage } = await openLog([withPattern(["people management"]), withPattern(["People Management"])]);
    await summarise(root);
    await act(() => choice(root, "ignore-suggestion")?.click());
    expect(part(root, "suggestion-outcome")?.textContent).toBe(en.rejectionSummary.suggestion.ignored);
    expect(storage.values.has(DEMOTION_PATTERNS_STORAGE_KEY)).toBe(false);
    await summarise(root);
    expect(part(root, "theme")).not.toBeNull();
    expect(part(root, "suggestion")).toBeNull();
    render(null, root);
    root.remove();
    container = undefined;
    const again = await openLog([withPattern(["people management"])], undefined, en, JSON.parse(storage.values.get(IGNORED_SUGGESTIONS_STORAGE_KEY) ?? "[]"));
    await summarise(again.root);
    expect(part(again.root, "suggestion")).toBeNull();
  });

  it("does not offer patterns that are already in the list, and reports an unreadable list without changing it", async () => {
    const present: DemotionPattern[] = [{ id: "pm", label: "PM", patterns: ["people management"], weight: 10, enabled: true }];
    const first = await openLog([withPattern(["people management"])], present);
    await summarise(first.root);
    expect(part(first.root, "suggestion")).toBeNull();
    render(null, first.root);
    first.root.remove();
    container = undefined;
    const { root, storage } = await openLog([withPattern(["people management"])]);
    storage.values.set(DEMOTION_PATTERNS_STORAGE_KEY, "{not json");
    await summarise(root);
    await act(() => choice(root, "accept-suggestion")?.click());
    expect(part(root, "suggestion-outcome")?.textContent).toContain("not valid JSON");
    expect(storage.values.get(DEMOTION_PATTERNS_STORAGE_KEY)).toBe("{not json");
  });

  it("is in German too", async () => {
    const { root } = await openLog([withPattern(["people management"])], undefined, de);
    await summarise(root);
    expect(part(root, "suggestion")?.textContent).toContain(de.rejectionSummary.suggestion.title);
    expect(choice(root, "accept-suggestion")?.textContent).toBe(de.rejectionSummary.suggestion.accept);
  });
});
