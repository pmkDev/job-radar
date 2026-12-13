// @vitest-environment happy-dom
import { applicationFor, applicationStoreOn, fakeAiProvider, memoryDocumentStore, withEventAdded, withNotes, type AiProvider, type Application, type ApplicationStore, type StructuredRequest } from "@job-radar/core";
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
const PLACEHOLDER = "placeholder-ai-key";

/** An invented rejected application: placeholder company and title, a text of its own. */
function rejected(id: string, title: string, text: string, appliedOn: string, options: { excerpt?: string; notes?: string; rejection?: boolean } = {}): Application {
  const { excerpt, notes, rejection = true } = options;
  const base = applicationFor({ snapshot: { id, sourceId: "fakeboard", source: "Fake Board", company: `Company ${id}`, title, locations: [], workModel: "unknown", remote: false }, text, appliedOn });
  const withRejection = rejection ? withEventAdded(base, { kind: "rejection", on: "2026-11-01", ...(excerpt === undefined ? {} : { excerpt }) }) : base;
  return notes === undefined ? withRejection : withNotes(withRejection, notes);
}

const FOUR = [
  rejected("r1", "Head of Platform", "You have led teams of 20+ people for many years.", "2026-10-01"),
  rejected("r2", "Director of Engineering", "Proven people management of several teams.", "2026-10-02", { excerpt: "We chose candidates with more management experience." }),
  rejected("r3", "Backend Engineer", "Kotlin and Spring.", "2026-10-03", { notes: "private note about the recruiter Casey Example" }),
  rejected("r4", "Founding Engineer", "Founder mindset, equity instead of salary.", "2026-10-04"),
];
const TWO = FOUR.slice(0, 2);

const answer = (themes: object[]) => JSON.stringify({ themes });
const THEMES = answer([
  { title: "People management", summary: "The postings ask for leading large teams.", applications: ["A3", "A4"] },
  { title: "Founder expectation", summary: "Only one posting wants a founder mindset.", applications: ["A1"] },
]);

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

interface Options {
  applications?: readonly Application[];
  answers?: readonly string[];
  task?: object;
  withKey?: boolean;
  withOllama?: boolean;
  messages?: Messages;
}

async function openLog(options: Options = {}) {
  const { applications = FOUR, answers = [THEMES], task, withKey = true, withOllama = false, messages = en } = options;
  const fake = fakeAiProvider({ structured: answers });
  const factory = vi.fn<AiProviderFactory>((): AiProvider => fake.provider);
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, markView: "all", filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    ...(withKey || withOllama ? { [KEYS_STORAGE_KEY]: JSON.stringify({ ...(withKey ? { [AI_KEY_VARS.anthropic]: PLACEHOLDER } : {}), ...(withOllama ? { [AI_KEY_VARS.ollama]: PLACEHOLDER } : {}) }) } : {}),
    ...(task ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ "rejection-summary": task }) } : {}),
  });
  const applicationStore: ApplicationStore = applicationStoreOn(memoryDocumentStore());
  for (const application of applications) await applicationStore.create(application);
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} applicationStore={applicationStore} createAiProvider={factory} plugins={[]} now={() => Date.UTC(2026, 11, 20, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  await act(() => container?.querySelector<HTMLButtonElement>('button[data-nav="applications"]')?.click());
  await vi.waitFor(() => expect(container?.querySelector(".application-log")).not.toBeNull());
  return { root: container, fake, factory };
}

const part = (root: HTMLElement, name: string) => root.querySelector<HTMLElement>(`.rejection-summary [data-part="${name}"]`);
const press = (root: HTMLElement) => act(() => part(root, "summarise")?.click());
const choose = (root: HTMLElement, choice: "confirm" | "decline") => act(() => root.querySelector<HTMLButtonElement>(`.rejection-summary [data-choice="${choice}"]`)?.click());
const sentTo = (fake: { requests: readonly unknown[] }) => (fake.requests as StructuredRequest[]).map((request) => request.prompt).join("\n");

describe("the rejection summary in the application log", () => {
  it("makes no call on page load and shows only the button and the count", async () => {
    const { root, fake, factory } = await openLog();
    expect(part(root, "summarise")?.textContent).toBe(en.rejectionSummary.button);
    expect(part(root, "scope")?.textContent).toBe("4 rejected applications in the log.");
    expect(fake.requests).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();
    expect(part(root, "confirm")).toBeNull();
  });

  it("shows the provider, what is sent and the estimate against the limit first, and sends nothing until confirmed", async () => {
    const { root, fake } = await openLog();
    await press(root);
    expect(fake.requests).toHaveLength(0);
    expect(part(root, "sends")?.textContent).toBe('Pressing "Send and summarise" sends the titles and texts of 4 rejected postings and 1 excerpt you saved to Anthropic (claude-sonnet-5-5).');
    expect(part(root, "confirm")?.textContent).toContain("Not sent: your notes, company names, links and dates.");
    expect(part(root, "estimate")?.textContent).toMatch(/^Estimated cost: up to \$[\d.,]+, within the limit of this task \(\$0[.,]25\)\.$/);
    expect(part(root, "estimate")?.getAttribute("data-status")).toBe("within-limit");
    await choose(root, "decline");
    expect(part(root, "confirm")).toBeNull();
    expect(fake.requests).toHaveLength(0);
  });

  it("shows the themes with the applications they rest on after the confirmation, and keeps a theme that rests on one application out", async () => {
    const { root, fake } = await openLog();
    await press(root);
    await choose(root, "confirm");
    await vi.waitFor(() => expect(part(root, "result")).not.toBeNull());
    expect(fake.requests).toHaveLength(1);
    const themes = [...root.querySelectorAll('.rejection-summary [data-part="theme"]')];
    expect(themes).toHaveLength(1);
    expect(themes[0]?.textContent).toContain("People management");
    expect(themes[0]?.textContent).toContain("The postings ask for leading large teams.");
    // Newest first: A3 is r2 (Director of Engineering), A4 is r1 (Head of Platform).
    expect([...(themes[0]?.querySelectorAll("button[data-application]") ?? [])].map((link) => link.getAttribute("data-application"))).toEqual(["r2", "r1"]);
    expect(part(root, "result")?.textContent).toContain("Based on 4 rejected applications");
    expect(part(root, "result")?.textContent).toContain("1 reason was left out");
  });

  it("opens an application of the result", async () => {
    const { root } = await openLog();
    await press(root);
    await choose(root, "confirm");
    await vi.waitFor(() => expect(part(root, "result")).not.toBeNull());
    await act(() => root.querySelector<HTMLButtonElement>('.rejection-summary button[data-application="r2"]')?.click());
    await vi.waitFor(() => expect(root.querySelector(".application-detail")).not.toBeNull());
    expect(root.querySelector(".detail-title")?.textContent).toBe("Director of Engineering");
  });

  it("says so when no theme recurs", async () => {
    const { root } = await openLog({ answers: [answer([])] });
    await press(root);
    await choose(root, "confirm");
    await vi.waitFor(() => expect(part(root, "no-themes")).not.toBeNull());
    expect(part(root, "no-themes")?.textContent).toContain("No reason recurs");
  });

  it("explains instead of calling with fewer rejections than the minimum", async () => {
    const { root, fake, factory } = await openLog({ applications: [...TWO, rejected("o1", "Open role", "Still waiting.", "2026-10-05", { rejection: false })] });
    expect(part(root, "scope")?.textContent).toBe("2 rejected applications in the log.");
    await press(root);
    expect(part(root, "notice")?.textContent).toBe("There are 2 rejected applications; a summary needs at least 3. With fewer, a recurring reason would be a coincidence. Nothing was sent.");
    expect(part(root, "confirm")).toBeNull();
    expect(fake.requests).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();
  });

  it("sends titles, posting texts and excerpts, and neither notes, company names nor ids", async () => {
    const { root, fake } = await openLog();
    await press(root);
    await choose(root, "confirm");
    await vi.waitFor(() => expect(part(root, "result")).not.toBeNull());
    const sent = sentTo(fake);
    expect(sent).toContain("Proven people management of several teams.");
    expect(sent).toContain("We chose candidates with more management experience.");
    for (const kept of ["Casey Example", "Company r1", "r1"]) expect(sent).not.toContain(kept);
  });

  it("asks with a stronger wording above the cost limit, and still only sends after the confirmation", async () => {
    const { root, fake } = await openLog({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.000001 } });
    await press(root);
    expect(part(root, "estimate")?.getAttribute("data-status")).toBe("needs-confirmation");
    expect(part(root, "estimate")?.textContent).toContain("above the limit of this task");
    expect(fake.requests).toHaveLength(0);
    await choose(root, "confirm");
    await vi.waitFor(() => expect(part(root, "result")).not.toBeNull());
    expect(fake.requests).toHaveLength(1);
  });

  it("names a local provider as running on this device, with no cost", async () => {
    const { root, fake } = await openLog({ withKey: false, withOllama: true, task: { provider: "ollama", model: "qwen3:14b", enabled: true, costLimitUsd: 0.25 } });
    await press(root);
    expect(part(root, "sends")?.textContent).toContain("Ollama (qwen3:14b), which runs on this device: nothing leaves it.");
    expect(part(root, "estimate")?.textContent).toBe("Estimated cost: none, the model runs on this device.");
    expect(fake.requests).toHaveLength(0);
  });

  it("says why when the task is off, and sends nothing", async () => {
    const { root, fake } = await openLog({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: false, costLimitUsd: 0.25 } });
    await press(root);
    expect(part(root, "notice")?.textContent).toContain("switched off");
    expect(fake.requests).toHaveLength(0);
  });

  it("says so when the provider has no key in this visit", async () => {
    const { root, fake } = await openLog({ withKey: false });
    await press(root);
    expect(part(root, "notice")?.textContent).toContain("Anthropic");
    expect(fake.requests).toHaveLength(0);
  });

  it("ends in a readable message after one repair retry when the answer does not follow the schema", async () => {
    const { root, fake } = await openLog({ answers: ["not json", '{"themes": "no"}'] });
    await press(root);
    await choose(root, "confirm");
    await vi.waitFor(() => expect(part(root, "notice")).not.toBeNull());
    expect(fake.requests).toHaveLength(2);
    expect(part(root, "notice")?.textContent).toContain("could not be used, even after one more try");
    expect(part(root, "result")).toBeNull();
  });

  it("is in German too", async () => {
    const { root } = await openLog({ messages: de });
    expect(part(root, "summarise")?.textContent).toBe(de.rejectionSummary.button);
    await press(root);
    expect(part(root, "sends")?.textContent).toContain("Senden und zusammenfassen");
    expect(part(root, "sends")?.textContent).toContain("4 abgelehnten Anzeigen");
  });
});
