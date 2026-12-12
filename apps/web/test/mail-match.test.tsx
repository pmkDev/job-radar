// @vitest-environment happy-dom
import { applicationFor, applicationStoreOn, fakeAiProvider, memoryDocumentStore, type Application, type ApplicationStore } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { exportLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

const view: RadarView = { rows: [jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead" })], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }] };

/** An invented mail: placeholder people, a reserved example domain and numbers that belong to no one. */
const MAIL = `Hello Jordan,

thank you for your application as Fleet Tools Lead (ref. 2026-0042). We would like to invite you to an interview next week on Tuesday morning.
Call me on +49 30 1234567 or write to erika.example@example.com.

Best regards
Erika Example
Example GmbH
Musterstraße 12, 10115 Berlin`;
const PASSAGE = "We would like to invite you to an interview next week";
/** Parts of the mail that must never reach the log unless the user picks them. */
const REST_OF_MAIL = ["ref. 2026-0042", "Tuesday morning", "Hello Jordan"];

const application = (id: string, company: string, title: string, appliedOn = "2026-12-01"): Application =>
  applicationFor({ snapshot: { id, sourceId: "fakeboard", source: "Fake Board", company, title, locations: ["Berlin"], workModel: "hybrid", remote: false }, text: "Build things.", appliedOn });

const APPLICATIONS = [
  application("a1", "Brightloom Example GmbH", "Fleet Tools Lead", "2026-12-02"),
  application("a2", "Brightloom Example GmbH", "Data Platform Engineer", "2026-12-03"),
  application("a3", "Northwind Placeholder AG", "Fleet Tools Lead", "2026-12-04"),
];

const answer = (changes: object = {}) => JSON.stringify({ class: "invitation", company: "Brightloom Example GmbH", role: "Fleet Tools Lead", confidence: 0.92, ...changes });

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

async function openLog(options: { answers?: readonly string[]; messages?: Messages; applications?: readonly Application[] } = {}) {
  const { answers = [answer()], messages = en, applications = APPLICATIONS } = options;
  const fake = fakeAiProvider({ structured: answers });
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, markView: "all", filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: "placeholder-ai-key" }),
  });
  const applicationStore = applicationStoreOn(memoryDocumentStore());
  for (const item of applications) await applicationStore.create(item);
  const markStore = memoryMarkStore();
  render(<App load={async () => view} messages={messages} storage={storage} markStore={markStore} applicationStore={applicationStore} createAiProvider={() => fake.provider} plugins={[]} now={() => Date.UTC(2026, 11, 20, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  await act(() => container?.querySelector<HTMLButtonElement>('button[data-nav="applications"]')?.click());
  await vi.waitFor(() => expect(container?.querySelector(".application-log")).not.toBeNull());
  return { root: container, applicationStore, storage, markStore };
}

const mailField = (root: HTMLElement) => root.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
const button = (root: HTMLElement, name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent?.trim() === name);
const part = (root: HTMLElement, name: string) => root.querySelector<HTMLElement>(`[data-part="${name}"]`);
const select = (root: HTMLElement, name: string) => root.querySelector<HTMLSelectElement>(`select[data-part="${name}"]`);
const set = (target: HTMLElement | null | undefined, value: string, event: "input" | "change" = "input") =>
  act(() => {
    if (!target) throw new Error("No such field");
    (target as HTMLInputElement).value = value;
    target.dispatchEvent(new Event(event, { bubbles: true }));
  });

async function classified(root: HTMLElement, messages = en, mail = MAIL): Promise<void> {
  await act(() => button(root, messages.mailPaste.open)?.click());
  set(mailField(root), mail);
  await act(() => button(root, messages.mailPaste.redact)?.click());
  await act(() => button(root, messages.mailPaste.classify.button)?.click());
  await vi.waitFor(() => expect(part(root, "match")).not.toBeNull());
}

const optionLabels = (root: HTMLElement, name: string) => [...(select(root, name)?.querySelectorAll("option") ?? [])].map((option) => option.textContent?.trim());
const get = async (store: ApplicationStore, id: string) => {
  const found = await store.get(id);
  if (!found) throw new Error(`No application ${id}`);
  return found;
};

describe("confirming a classified mail", () => {
  it("proposes the matching application with the status of the class and the day of today, and writes nothing yet", async () => {
    const { root, applicationStore } = await openLog();
    await classified(root);
    expect(select(root, "application")?.value).toBe("a1");
    expect(optionLabels(root, "application")[1]).toBe("Brightloom Example GmbH: Fleet Tools Lead (100 % match)");
    expect(select(root, "status")?.value).toBe("invitation");
    expect(part(root, "day")).toHaveProperty("value", "2026-12-20");
    expect(await applicationStore.dataset()).toEqual({ schemaVersion: 1, applications: expect.arrayContaining(APPLICATIONS) });
    expect((await get(applicationStore, "a1")).events).toHaveLength(1);
  });

  it("saves the confirmed status, day and the picked passage only, and shows it in the log", async () => {
    const { root, applicationStore } = await openLog();
    await classified(root);
    const mail = mailField(root);
    if (!mail) throw new Error("No mail field");
    const start = mail.value.indexOf(PASSAGE);
    mail.setSelectionRange(start, start + PASSAGE.length);
    await act(() => part(root, "use-selection")?.click());
    expect(part(root, "excerpt")).toHaveProperty("value", PASSAGE);
    set(part(root, "day"), "2026-12-18");
    await act(() => part(root, "save-match")?.click());
    await vi.waitFor(() => expect(part(root, "match-saved")).not.toBeNull());
    expect(part(root, "match-saved")?.textContent).toContain("Saved to Brightloom Example GmbH: Fleet Tools Lead");
    const saved = await get(applicationStore, "a1");
    expect(saved.events).toEqual([
      { kind: "applied", on: "2026-12-02" },
      { kind: "invitation", on: "2026-12-18", excerpt: PASSAGE },
    ]);
    expect(saved.notes).toBe("");
    expect(root.querySelector('tr[data-application="a1"] [data-part="status"]')?.textContent).toBe("Invitation");
  });

  it("changes nothing when cancelled", async () => {
    const { root, applicationStore } = await openLog();
    await classified(root);
    set(select(root, "status"), "offer", "change");
    await act(() => part(root, "cancel-match")?.click());
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect((await applicationStore.dataset()).applications).toEqual(expect.arrayContaining(APPLICATIONS));
    expect((await applicationStore.list()).every(({ events, notes }) => events.length === 1 && notes === "")).toBe(true);
  });

  it("lets the user change the match, the status and the day", async () => {
    const { root, applicationStore } = await openLog();
    await classified(root);
    expect(optionLabels(root, "application")).toEqual(["Choose an application", "Brightloom Example GmbH: Fleet Tools Lead (100 % match)", "Brightloom Example GmbH: Data Platform Engineer (70 % match)", "Northwind Placeholder AG: Fleet Tools Lead"]);
    set(select(root, "application"), "a2", "change");
    set(select(root, "status"), "offer", "change");
    set(part(root, "day"), "2026-12-10");
    await act(() => part(root, "save-match")?.click());
    await vi.waitFor(() => expect(part(root, "match-saved")).not.toBeNull());
    expect((await get(applicationStore, "a2")).events.map(({ kind, on }) => `${kind} ${on}`)).toEqual(["applied 2026-12-03", "offer 2026-12-10"]);
    expect((await get(applicationStore, "a1")).events).toHaveLength(1);
  });

  it("proposes nothing for an unknown company, lets the user pick by hand and keeps Save off until then", async () => {
    const { root, applicationStore } = await openLog({ answers: [answer({ company: "Zephyr Imaginary Works", role: "Chief Imagination Officer" })] });
    await classified(root);
    expect(part(root, "no-proposal")?.textContent).toContain("No application fits");
    expect(select(root, "application")?.value).toBe("");
    expect(optionLabels(root, "application").join("|")).not.toContain("match)");
    expect(part(root, "save-match")).toHaveProperty("disabled", true);
    set(select(root, "application"), "a3", "change");
    expect(part(root, "save-match")).toHaveProperty("disabled", false);
    await act(() => part(root, "save-match")?.click());
    await vi.waitFor(() => expect(part(root, "match-saved")).not.toBeNull());
    expect((await get(applicationStore, "a3")).events[1]).toEqual({ kind: "invitation", on: "2026-12-20" });
  });

  it("stores a question as a note line and adds no event or status", async () => {
    const { root, applicationStore } = await openLog({ answers: [answer({ class: "question" })] });
    await classified(root);
    expect(select(root, "status")?.value).toBe("note");
    set(part(root, "excerpt"), "Could you send your salary range?");
    await act(() => part(root, "save-match")?.click());
    await vi.waitFor(() => expect(part(root, "match-saved")).not.toBeNull());
    expect(part(root, "match-saved")?.textContent).toContain("Added a note");
    const saved = await get(applicationStore, "a1");
    expect(saved.events).toHaveLength(1);
    expect(saved.notes).toBe("2026-12-20 · Mail, Question: Could you send your salary range?");
  });

  it("starts a mail of the class other as a note too", async () => {
    const { root } = await openLog({ answers: [answer({ class: "other" })] });
    await classified(root);
    expect(select(root, "status")?.value).toBe("note");
  });

  it("starts acknowledgement and rejection on their statuses", async () => {
    const first = await openLog({ answers: [answer({ class: "acknowledgement" })] });
    await classified(first.root);
    expect(select(first.root, "status")?.value).toBe("acknowledged");
    render(null, first.root);
    first.root.remove();
    container = undefined;
    const second = await openLog({ answers: [answer({ class: "rejection" })] });
    await classified(second.root);
    expect(select(second.root, "status")?.value).toBe("rejection");
  });

  it("refuses a day before the application with the reason and writes nothing", async () => {
    const { root, applicationStore } = await openLog();
    await classified(root);
    set(part(root, "day"), "2026-11-01");
    await act(() => part(root, "save-match")?.click());
    await vi.waitFor(() => expect(part(root, "match-problem")).not.toBeNull());
    expect(part(root, "match-problem")?.textContent).toContain("before the application");
    expect((await get(applicationStore, "a1")).events).toHaveLength(1);
    expect(part(root, "match-saved")).toBeNull();
  });

  it("keeps the rest of the mail out of the stored application and out of the backup", async () => {
    const { root, applicationStore, storage, markStore } = await openLog();
    await classified(root);
    const mail = mailField(root);
    if (!mail) throw new Error("No mail field");
    const start = mail.value.indexOf(PASSAGE);
    mail.setSelectionRange(start, start + PASSAGE.length);
    await act(() => part(root, "use-selection")?.click());
    await act(() => part(root, "save-match")?.click());
    await vi.waitFor(() => expect(part(root, "match-saved")).not.toBeNull());
    const dataset = JSON.stringify(await applicationStore.dataset());
    const backup = await exportLocalData(webLocalDataStores({ storage, markStore, applicationStore }), Date.UTC(2026, 11, 20, 12));
    for (const text of [dataset, backup]) {
      expect(text).toContain(PASSAGE);
      for (const rest of [...REST_OF_MAIL, "erika.example", "1234567", "Musterstraße", "Erika Example"]) expect(text).not.toContain(rest);
    }
    expect(JSON.parse(dataset).applications.find(({ id }: { id: string }) => id === "a1").events[1]).toEqual({ kind: "invitation", on: "2026-12-20", excerpt: PASSAGE });
  });

  it("asks to select a passage first when nothing is selected, and keeps the excerpt empty", async () => {
    const { root, applicationStore } = await openLog();
    await classified(root);
    await act(() => part(root, "use-selection")?.click());
    expect(part(root, "select-hint")).not.toBeNull();
    await act(() => part(root, "save-match")?.click());
    await vi.waitFor(() => expect(part(root, "match-saved")).not.toBeNull());
    expect((await get(applicationStore, "a1")).events[1]).toEqual({ kind: "invitation", on: "2026-12-20" });
  });

  it("says so when the log has no application to match to", async () => {
    const { root, applicationStore } = await openLog({ applications: [] });
    await act(() => button(root, en.mailPaste.open)?.click());
    set(mailField(root), MAIL);
    await act(() => button(root, en.mailPaste.redact)?.click());
    await act(() => button(root, en.mailPaste.classify.button)?.click());
    await vi.waitFor(() => expect(part(root, "match")).not.toBeNull());
    expect(part(root, "match")?.textContent).toContain("no applications");
    expect(part(root, "save-match")).toBeNull();
    expect(await applicationStore.list()).toEqual([]);
  });

  it("shows the saved excerpt on the timeline of the application", async () => {
    const { root } = await openLog();
    await classified(root);
    set(part(root, "excerpt"), "We would like to invite you.");
    await act(() => part(root, "save-match")?.click());
    await vi.waitFor(() => expect(part(root, "match-saved")).not.toBeNull());
    await act(() => button(root, en.mailPaste.close)?.click());
    await act(() => root.querySelector<HTMLButtonElement>('tr[data-application="a1"] button')?.click());
    await vi.waitFor(() => expect(root.querySelector(".application-timeline")).not.toBeNull());
    expect(root.querySelector('.application-timeline [data-kind="invitation"] [data-part="excerpt"]')?.textContent).toBe("We would like to invite you.");
  });

  it("speaks German when the page does", async () => {
    const { root } = await openLog({ messages: de, answers: [answer({ class: "rejection" })] });
    await classified(root, de, "Hallo Jordan,\n\nleider müssen wir Ihnen für die Stelle Fleet Tools Lead bei Brightloom absagen.");
    expect(part(root, "match")?.textContent).toContain("Einer Bewerbung zuordnen");
    expect(select(root, "status")?.value).toBe("rejection");
    await act(() => part(root, "save-match")?.click());
    await vi.waitFor(() => expect(part(root, "match-saved")).not.toBeNull());
    expect(part(root, "match-saved")?.textContent).toContain("Gespeichert bei Brightloom Example GmbH");
  });
});
