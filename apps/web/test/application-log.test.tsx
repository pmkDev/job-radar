// @vitest-environment happy-dom
import { applicationFor, applicationStoreOn, cvVersionStoreOn, memoryDocumentStore, parseApplicationDataset, withEventAdded, type Application, type ApplicationStore, type CvVersionStore } from "@job-radar/core";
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

const posting = (id: string, company: string, title: string) => ({ id, sourceId: "fakeboard", source: "Fake Board", company, title, locations: ["Berlin"], workModel: "hybrid" as const, remote: false, url: `https://fakeboard.invalid/${id}` });
const application = (id: string, company: string, title: string, appliedOn: string, ...text: [string?]): Application => applicationFor({ snapshot: posting(id, company, title), text: text.length === 0 ? `Frozen text of ${title}.` : text[0], appliedOn });

/** Two invented applications; the posting of the older one is not in the radar any more. */
async function seeded(): Promise<ApplicationStore> {
  const store = applicationStoreOn(memoryDocumentStore());
  await store.create(withEventAdded(application("fakeboard:old", "Globex", "Data Analyst", "2026-11-20", "Analyse data.\n• SQL\n• Python"), { kind: "rejection", on: "2026-12-02" }));
  await store.create(application("fakeboard:new", "Acme Widgets", "Platform Engineer", "2026-12-05"));
  return store;
}

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

async function mount(applicationStore: ApplicationStore | undefined, messages = en, address = "/", settings: Record<string, unknown> = {}, cvVersionStore?: CvVersionStore): Promise<HTMLElement> {
  window.history.replaceState(null, "", address);
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, markView: "all", filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true, ...settings }) });
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} {...(applicationStore ? { applicationStore } : {})} {...(cvVersionStore ? { cvVersionStore } : {})} now={() => NOW} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return container;
}

const click = (element: Element | null | undefined) => act(() => (element as HTMLElement | null | undefined)?.click());
const navEntry = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('button[data-nav="applications"]');
const rows = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("tr[data-application]")];
const cells = (row: HTMLElement) => [...row.querySelectorAll("td, th")].map((cell) => cell.textContent?.trim());

async function openLog(root: HTMLElement): Promise<void> {
  click(navEntry(root));
  await vi.waitFor(() => expect(rows(root).length).toBeGreaterThan(0));
}

async function openApplication(root: HTMLElement, title: string, company: string): Promise<void> {
  click(root.querySelector(`button[aria-label="Open application: ${title} at ${company}"]`));
  await vi.waitFor(() => expect(root.querySelector(".application-detail")).not.toBeNull());
}

const setValue = (field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null, value: string) =>
  act(() => {
    if (!field) throw new Error("No such field");
    field.value = value;
    field.dispatchEvent(new Event(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement ? "input" : "change", { bubbles: true }));
  });

describe("the application log list", () => {
  it("lists the applications newest first with company, title, status and the day of the last event", async () => {
    const root = await mount(await seeded());
    await openLog(root);
    expect(rows(root).map(cells)).toEqual([
      ["Acme Widgets", "Platform Engineer", "Applied", "Dec 5, 2026"],
      ["Globex", "Data Analyst", "Rejection", "Dec 2, 2026"],
    ]);
  });

  it("says so when there are no applications", async () => {
    const root = await mount(applicationStoreOn(memoryDocumentStore()));
    click(navEntry(root));
    await vi.waitFor(() => expect(root.querySelector(".application-log .empty")?.textContent).toContain("No applications yet"));
  });

  it("opens from the address and leaves for the radar from the sidebar", async () => {
    const root = await mount(await seeded(), en, "/?page=applications");
    await vi.waitFor(() => expect(rows(root)).toHaveLength(2));
    expect(navEntry(root)?.getAttribute("aria-pressed")).toBe("true");
    click(root.querySelector('nav[aria-label="Lists"] button.nav-item, nav button.nav-item'));
    await vi.waitFor(() => expect(root.querySelector("table.jobs [data-posting], tr[data-posting]")).not.toBeNull());
    expect(rows(root)).toHaveLength(0);
    expect(window.location.search).toBe("");
  });

  it("reads in German", async () => {
    const root = await mount(await seeded(), de);
    await openLog(root);
    expect(rows(root).map(cells)[1]).toEqual(["Globex", "Data Analyst", "Absage", "02.12.2026"]);
  });
});

describe("no answer and overdue", () => {
  // NOW is 2026-12-20. Invented applications with their last event 30 days ago, 31 days ago and in the last days.
  async function silent(): Promise<ApplicationStore> {
    const store = applicationStoreOn(memoryDocumentStore());
    await store.create(application("fakeboard:exact", "Exact Corp", "Exact Role", "2026-11-20"));
    await store.create(application("fakeboard:late", "Late Corp", "Late Role", "2026-11-19"));
    await store.create(withEventAdded(application("fakeboard:acked", "Acked Corp", "Acked Role", "2026-10-01"), { kind: "acknowledged", on: "2026-11-01" }));
    await store.create(withEventAdded(application("fakeboard:invited", "Invited Corp", "Invited Role", "2026-10-01"), { kind: "invitation", on: "2026-11-01" }));
    await store.create(withEventAdded(withEventAdded(application("fakeboard:fresh-invite", "Fresh Corp", "Fresh Role", "2026-10-01"), { kind: "invitation", on: "2026-11-01" }), { kind: "interview", on: "2026-12-18" }));
    await store.create(withEventAdded(application("fakeboard:rejected", "Rejected Corp", "Rejected Role", "2026-09-01"), { kind: "rejection", on: "2026-09-10" }));
    await store.create(withEventAdded(application("fakeboard:offered", "Offered Corp", "Offered Role", "2026-09-01"), { kind: "offer", on: "2026-09-10" }));
    return store;
  }
  const statuses = (root: HTMLElement) => Object.fromEntries(rows(root).map((row) => [row.querySelector("td")?.textContent, row.querySelector('[data-part="status"]')?.textContent]));

  it("shows no answer after the period, overdue after an invitation, and the real status otherwise", async () => {
    const store = await silent();
    const root = await mount(store);
    await openLog(root);
    expect(statuses(root)).toEqual({
      "Exact Corp": "Applied",
      "Late Corp": "No answer",
      "Acked Corp": "No answer",
      "Invited Corp": "Overdue",
      "Fresh Corp": "Interview",
      "Rejected Corp": "Rejection",
      "Offered Corp": "Offer",
    });
    // Nothing is written: the stored applications are as they were.
    expect((await store.get("fakeboard:late"))?.events).toEqual([{ kind: "applied", on: "2026-11-19" }]);
    expect((await store.get("fakeboard:invited"))?.events.map(({ kind }) => kind)).toEqual(["applied", "invitation"]);
  });

  it("changes with the period in the settings, without rewriting the applications", async () => {
    const root = await mount(await silent(), en, "/", { noAnswerDays: 90 });
    await openLog(root);
    expect(statuses(root)).toMatchObject({ "Late Corp": "Applied", "Acked Corp": "Acknowledged", "Invited Corp": "Invitation" });
    render(null, container as HTMLElement);
    container?.remove();
    const shorter = await mount(await silent(), en, "/", { noAnswerDays: 10 });
    await openLog(shorter);
    expect(statuses(shorter)).toMatchObject({ "Exact Corp": "No answer", "Fresh Corp": "Interview" });
  });

  it("explains the derived status on the application page and reads in German", async () => {
    const root = await mount(await silent(), de);
    await openLog(root);
    expect(statuses(root)).toMatchObject({ "Late Corp": "Keine Antwort", "Invited Corp": "Überfällig" });
    click(root.querySelector('button[aria-label="Bewerbung öffnen: Invited Role bei Invited Corp"]'));
    await vi.waitFor(() => expect(root.querySelector('[data-part="status"]')?.textContent).toContain("Überfällig"));
    expect(root.querySelector('[data-part="silent-hint"]')?.textContent).toContain("30 Tage");
  });

  it("shows the real status again when an event is added", async () => {
    const store = await silent();
    const root = await mount(store);
    await openLog(root);
    await openApplication(root, "Invited Role", "Invited Corp");
    expect(root.querySelector('[data-part="status"]')?.textContent).toContain("Overdue");
    expect(root.querySelector('[data-part="silent-hint"]')).not.toBeNull();
    const form = root.querySelector<HTMLFormElement>("form.application-event-form:last-of-type")!;
    setValue(form.querySelector("select"), "interview");
    setValue(form.querySelector('input[type="date"]'), "2026-12-19");
    await act(async () => void form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(root.querySelector('[data-part="status"]')?.textContent).toContain("Interview"));
    expect(root.querySelector('[data-part="silent-hint"]')).toBeNull();
  });

  it("does not offer no answer as an event to add", async () => {
    const root = await mount(await silent());
    await openLog(root);
    await openApplication(root, "Late Role", "Late Corp");
    const options = [...root.querySelectorAll<HTMLOptionElement>("form.application-event-form:last-of-type option")].map((option) => option.textContent);
    expect(options).toEqual(["Acknowledged", "Invitation", "Interview", "Offer", "Rejection"]);
  });
});

describe("the application page", () => {
  it("shows the frozen posting even though the posting is no longer in the radar", async () => {
    const root = await mount(await seeded());
    await openLog(root);
    await openApplication(root, "Data Analyst", "Globex");
    expect(root.querySelector("article")?.textContent).toContain("Analyse data.");
    expect([...root.querySelectorAll("article li")].map((item) => item.textContent)).toContain("SQL");
    expect(root.querySelector('[data-part="status"]')?.textContent).toContain("Rejection");
    expect(root.querySelector("a.open-posting")?.getAttribute("href")).toBe("https://fakeboard.invalid/fakeboard:old");
  });

  it("says that the text is missing for an application made without it", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    await store.create(application("fakeboard:x", "Initech", "Support Engineer", "2026-12-01", undefined));
    const root = await mount(store);
    await openLog(root);
    await openApplication(root, "Support Engineer", "Initech");
    expect(root.querySelector('[data-part="text-missing"]')).not.toBeNull();
  });

  it("shows the CV version link when there is one and the variant by its id", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    await store.create({ ...application("fakeboard:x", "Initech", "Support Engineer", "2026-12-01"), cvVersionId: "cv-2026-12", variantId: "support" });
    const root = await mount(store);
    await openLog(root);
    await openApplication(root, "Support Engineer", "Initech");
    const facts = root.querySelector("dl.facts")?.textContent ?? "";
    expect(facts).toContain("CV versioncv-2026-12");
    expect(facts).toContain("Role variantsupport");
  });

  it("shows the date of the linked CV version", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    const versions = cvVersionStoreOn(memoryDocumentStore(), { newId: () => "cv-linked", now: () => Date.UTC(2026, 11, 3, 9) });
    const cv = { schemaVersion: 1, promptVersion: "cv-generation@1", model: "fake-model", language: "en" as const, headings: { summary: "Summary", experience: "Experience", skills: "Skills", education: "Education", languages: "Languages" }, contact: [], sections: [{ kind: "summary" as const, lines: [{ text: "Invented line.", factIds: ["pos-1"] }] }] };
    await versions.save({ postingId: "fakeboard:x", cv });
    await store.create({ ...application("fakeboard:x", "Initech", "Support Engineer", "2026-12-01"), cvVersionId: "cv-linked" });
    const root = await mount(store, en, "/", {}, versions);
    await openLog(root);
    await openApplication(root, "Support Engineer", "Initech");
    await vi.waitFor(() => expect(root.querySelector("dl.facts")?.textContent).toContain(`CV version${en.applicationLog.cvVersionSaved(en.day("2026-12-03"))}`));
  });

  it("shows no CV version without a link", async () => {
    const root = await mount(await seeded());
    await openLog(root);
    await openApplication(root, "Platform Engineer", "Acme Widgets");
    expect(root.querySelector("dl.facts")?.textContent).not.toContain("CV version");
  });

  it("goes back to the list", async () => {
    const root = await mount(await seeded());
    await openLog(root);
    await openApplication(root, "Platform Engineer", "Acme Widgets");
    click([...root.querySelectorAll<HTMLButtonElement>(".detail-bar button")].find((button) => button.textContent?.includes("Back to the applications")));
    await vi.waitFor(() => expect(rows(root)).toHaveLength(2));
  });
});

describe("editing the timeline", () => {
  const addEvent = async (root: HTMLElement, kind: string, day: string) => {
    const form = root.querySelector<HTMLFormElement>("form.application-event-form:last-of-type");
    if (!form) throw new Error("No form");
    setValue(form.querySelector("select"), kind);
    setValue(form.querySelector('input[type="date"]'), day);
    await act(async () => void form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  };
  const timeline = (root: HTMLElement) => [...root.querySelectorAll(".application-timeline ol > li")].map((item) => item.querySelector(".event-kind")?.textContent);

  it("adds several interviews and orders the events by day", async () => {
    const store = await seeded();
    const root = await mount(store);
    await openLog(root);
    await openApplication(root, "Platform Engineer", "Acme Widgets");
    await addEvent(root, "interview", "2026-12-15");
    await vi.waitFor(() => expect(timeline(root)).toEqual(["Applied", "Interview"]));
    await addEvent(root, "invitation", "2026-12-08");
    await vi.waitFor(() => expect(timeline(root)).toEqual(["Applied", "Invitation", "Interview"]));
    await addEvent(root, "interview", "2026-12-18");
    await vi.waitFor(() => expect(timeline(root)).toEqual(["Applied", "Invitation", "Interview", "Interview"]));
    expect((await store.get("fakeboard:new"))?.events.map(({ kind, on }) => `${kind} ${on}`)).toEqual(["applied 2026-12-05", "invitation 2026-12-08", "interview 2026-12-15", "interview 2026-12-18"]);
    expect(root.querySelector('[data-part="status"]')?.textContent).toContain("Interview");
  });

  it("refuses an invalid day, a day before the application and an empty day, and stores nothing", async () => {
    const store = await seeded();
    const root = await mount(store);
    await openLog(root);
    await openApplication(root, "Platform Engineer", "Acme Widgets");
    for (const day of ["2026-02-30", "2026-12-04", ""]) {
      await addEvent(root, "interview", day);
      await vi.waitFor(() => expect(root.querySelector('[data-part="event-problem"]')?.textContent).toContain("not valid"));
      expect((await store.get("fakeboard:new"))?.events).toHaveLength(1);
    }
  });

  it("changes the day of an event", async () => {
    const store = await seeded();
    const root = await mount(store);
    await openLog(root);
    await openApplication(root, "Data Analyst", "Globex");
    click(root.querySelector('button[aria-label="Edit Rejection on Dec 2, 2026"]'));
    const form = await vi.waitFor(() => {
      const found = root.querySelector<HTMLFormElement>(".application-timeline ol form");
      expect(found).not.toBeNull();
      return found as HTMLFormElement;
    });
    setValue(form.querySelector('input[type="date"]'), "2026-12-09");
    await act(async () => void form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(async () => expect((await store.get("fakeboard:old"))?.events[1]).toEqual({ kind: "rejection", on: "2026-12-09" }));
  });

  it("removes an event and the status follows", async () => {
    const store = await seeded();
    const root = await mount(store);
    await openLog(root);
    await openApplication(root, "Data Analyst", "Globex");
    expect(root.querySelector('button[aria-label^="Remove Applied"]')).toBeNull();
    click(root.querySelector('button[aria-label="Remove Rejection on Dec 2, 2026"]'));
    await vi.waitFor(() => expect(root.querySelector('[data-part="status"]')?.textContent).toContain("Applied"));
    expect((await store.get("fakeboard:old"))?.events).toHaveLength(1);
  });
});

describe("notes", () => {
  it("are saved, shown again after a reload and carried by the backup dataset", async () => {
    const store = await seeded();
    let root = await mount(store);
    await openLog(root);
    await openApplication(root, "Platform Engineer", "Acme Widgets");
    setValue(root.querySelector("textarea"), "Spoke with the team lead; asked about on-call.");
    click([...root.querySelectorAll("button")].find((button) => button.textContent === "Save notes"));
    await vi.waitFor(async () => expect((await store.get("fakeboard:new"))?.notes).toBe("Spoke with the team lead; asked about on-call."));
    render(null, root);
    root.remove();
    root = await mount(store);
    await openLog(root);
    await openApplication(root, "Platform Engineer", "Acme Widgets");
    expect(root.querySelector("textarea")?.value).toBe("Spoke with the team lead; asked about on-call.");
    // A backup round trip keeps them.
    const restored = applicationStoreOn(memoryDocumentStore());
    await restored.replaceDataset(parseApplicationDataset(JSON.parse(JSON.stringify(await store.dataset()))));
    expect((await restored.get("fakeboard:new"))?.notes).toBe("Spoke with the team lead; asked about on-call.");
  });

  it("are saved when the field loses the focus", async () => {
    const store = await seeded();
    const root = await mount(store);
    await openLog(root);
    await openApplication(root, "Platform Engineer", "Acme Widgets");
    const field = root.querySelector("textarea");
    setValue(field, "Offer expected next week.");
    await act(async () => void field?.dispatchEvent(new Event("blur")));
    await vi.waitFor(async () => expect((await store.get("fakeboard:new"))?.notes).toBe("Offer expected next week."));
  });
});

describe("without an application store (the claude.ai artifact)", () => {
  it("has no navigation entry and no page", async () => {
    const root = await mount(undefined);
    expect(navEntry(root)).toBeNull();
    expect(root.textContent).not.toContain("Applications");
  });

  it("shows the radar for an address that names the log", async () => {
    const root = await mount(undefined, en, "/?page=applications");
    expect(root.querySelector("tr[data-posting]")).not.toBeNull();
    expect(root.querySelector(".application-log")).toBeNull();
  });
});
