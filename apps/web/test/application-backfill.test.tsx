// @vitest-environment happy-dom
import { applicationFor, applicationStoreOn, memoryDocumentStore, type ApplicationStore } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

const view: RadarView = { rows: [jobRow({ id: "fakeboard:b1", title: "Backend Engineer" })], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }] };
const NOW = Date.UTC(2026, 11, 20, 12);

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

async function mount(applicationStore: ApplicationStore, messages = en, markStore = memoryMarkStore()): Promise<HTMLElement> {
  window.history.replaceState(null, "", "/?page=applications");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, markView: "all", filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
  render(<App load={async () => view} messages={messages} storage={storage} markStore={markStore} applicationStore={applicationStore} now={() => NOW} />, container);
  await vi.waitFor(() => expect(container?.querySelector(".application-log")).not.toBeNull());
  return container;
}

const click = (element: Element | null | undefined) => act(() => (element as HTMLElement | null | undefined)?.click());
const openForm = async (root: HTMLElement, label = "Add a past application") => {
  click([...root.querySelectorAll("button")].find((button) => button.textContent === label));
  await vi.waitFor(() => expect(root.querySelector("form.application-backfill-form")).not.toBeNull());
};
const field = (root: HTMLElement, name: string) => root.querySelector<HTMLInputElement & HTMLTextAreaElement>(`form.application-backfill-form [name="${name}"]`);
const setField = (root: HTMLElement, name: string, value: string) =>
  act(() => {
    const element = field(root, name);
    if (!element) throw new Error(`No field ${name}`);
    element.value = value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
const submit = (root: HTMLElement) => act(async () => void root.querySelector("form.application-backfill-form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const problems = (root: HTMLElement) => Object.fromEntries([...root.querySelectorAll<HTMLElement>("form.application-backfill-form [data-field]")].map((node) => [node.dataset["field"], node.textContent]));
const rows = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("tr[data-application]")];
const rowText = (root: HTMLElement) => rows(root).map((row) => [...row.querySelectorAll("td, th")].map((cell) => cell.textContent?.trim()));

async function fill(root: HTMLElement, values: Partial<Record<"company" | "title" | "url" | "appliedOn" | "text", string>>) {
  const all = { company: "Initech", title: "Support Engineer", url: "", appliedOn: "2026-12-10", text: "", ...values };
  for (const [name, value] of Object.entries(all)) await setField(root, name, value);
}

describe("the backfill form", () => {
  it("opens from the log, also when the log is empty, and closes without storing anything", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const root = await mount(store);
    expect(root.querySelector("form.application-backfill-form")).toBeNull();
    await openForm(root);
    click([...root.querySelectorAll("form.application-backfill-form button")].find((button) => button.textContent === "Cancel"));
    await vi.waitFor(() => expect(root.querySelector("form.application-backfill-form")).toBeNull());
    expect(await store.list()).toEqual([]);
  });

  it("requires company, title and day and says so beside the fields, storing nothing", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const root = await mount(store);
    await openForm(root);
    await submit(root);
    expect(problems(root)).toEqual({ company: "Enter the company.", title: "Enter the job title.", appliedOn: "Enter the day you applied as a real day." });
    expect(field(root, "company")?.getAttribute("aria-invalid")).toBe("true");
    expect(field(root, "company")?.getAttribute("aria-describedby")).toBe("backfill-company-problem");
    expect(field(root, "url")?.getAttribute("aria-invalid")).toBeNull();
    expect(await store.list()).toEqual([]);
  });

  it("refuses a link that is not http or https, and a day that does not exist", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const root = await mount(store);
    await openForm(root);
    // A browser without a date picker shows a plain text field; there a day that does not exist can be typed.
    act(() => void (field(root, "appliedOn")!.type = "text"));
    await fill(root, { url: "javascript:alert(1)", appliedOn: "2026-02-30" });
    await submit(root);
    expect(problems(root)).toEqual({ url: "Enter a link that starts with http:// or https://, or leave it empty.", appliedOn: "This day does not exist. Enter a real day." });
    expect(await store.list()).toEqual([]);
  });

  it("clears the messages once the fields are right and stores the application", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const root = await mount(store);
    await openForm(root);
    await submit(root);
    expect(Object.keys(problems(root))).toHaveLength(3);
    await fill(root, { url: "https://careers.example.invalid/42" });
    await submit(root);
    await vi.waitFor(() => expect(root.querySelector("form.application-backfill-form")).toBeNull());
    expect(await store.list()).toHaveLength(1);
  });

  it("adds an application with the pasted text, which appears in the log and opens with that text", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const root = await mount(store);
    await openForm(root);
    await fill(root, { url: "https://careers.example.invalid/42", text: "Help customers.\n• Ticketing\n• Phone" });
    await submit(root);
    await vi.waitFor(() => expect(rows(root)).toHaveLength(1));
    expect(rowText(root)).toEqual([["Initech", "Support Engineer", "Applied", "Dec 10, 2026"]]);
    const [stored] = await store.list();
    expect(stored?.snapshot).toMatchObject({ company: "Initech", title: "Support Engineer", url: "https://careers.example.invalid/42", source: "", text: "Help customers.\n• Ticketing\n• Phone" });
    expect(stored?.textMissing).toBe(false);
    expect(stored?.events).toEqual([{ kind: "applied", on: "2026-12-10" }]);
    click(root.querySelector('button[aria-label="Open application: Support Engineer at Initech"]'));
    await vi.waitFor(() => expect(root.querySelector(".application-detail")).not.toBeNull());
    expect(root.querySelector("article")?.textContent).toContain("Help customers.");
    expect(root.querySelector('[data-part="text-missing"]')).toBeNull();
    expect(root.querySelector("a.open-posting")?.getAttribute("href")).toBe("https://careers.example.invalid/42");
  });

  it("says that the text is missing for an application added without text, and creates no applied mark", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const marks = memoryMarkStore();
    const root = await mount(store, en, marks);
    await openForm(root);
    await fill(root, {});
    await submit(root);
    await vi.waitFor(() => expect(rows(root)).toHaveLength(1));
    expect((await store.list())[0]?.textMissing).toBe(true);
    expect((await marks.load()).marks).toEqual([]);
    click(root.querySelector('button[aria-label="Open application: Support Engineer at Initech"]'));
    await vi.waitFor(() => expect(root.querySelector('[data-part="text-missing"]')?.textContent).toContain("without the posting text"));
    expect(root.querySelector("a.open-posting")).toBeNull();
  });

  it("allows two applications for the same company and title", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const root = await mount(store);
    for (const day of ["2026-12-01", "2026-12-10"]) {
      await openForm(root);
      await fill(root, { appliedOn: day });
      await submit(root);
      await vi.waitFor(() => expect(root.querySelector("form.application-backfill-form")).toBeNull());
    }
    expect(rowText(root)).toEqual([
      ["Initech", "Support Engineer", "Applied", "Dec 10, 2026"],
      ["Initech", "Support Engineer", "Applied", "Dec 1, 2026"],
    ]);
    expect(new Set((await store.list()).map(({ id }) => id)).size).toBe(2);
  });

  it("stays beside the other applications of the log", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    await store.create(applicationFor({ snapshot: { id: "fakeboard:p1", sourceId: "fakeboard", source: "Fake Board", company: "Acme Widgets", title: "Platform Engineer", locations: ["Berlin"], workModel: "hybrid", remote: false }, text: "Text.", appliedOn: "2026-12-05" }));
    const root = await mount(store);
    await openForm(root);
    await fill(root, {});
    await submit(root);
    await vi.waitFor(() => expect(rows(root)).toHaveLength(2));
    expect(rowText(root).map(([company]) => company)).toEqual(["Initech", "Acme Widgets"]);
  });

  it("keeps the form open and shows the reason when the store refuses", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const failing: ApplicationStore = { ...store, create: async () => Promise.reject(new Error("disk full")) };
    const root = await mount(failing);
    await openForm(root);
    await fill(root, {});
    await submit(root);
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("disk full"));
    expect(root.querySelector("form.application-backfill-form")).not.toBeNull();
  });

  it("reads in German, with the messages beside the fields", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const root = await mount(store, de);
    await openForm(root, "Frühere Bewerbung hinzufügen");
    await submit(root);
    expect(problems(root)).toEqual({ company: "Gib das Unternehmen an.", title: "Gib den Stellentitel an.", appliedOn: "Gib den Tag der Bewerbung als echten Tag an." });
  });
});
