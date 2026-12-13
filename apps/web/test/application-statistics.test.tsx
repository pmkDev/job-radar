// @vitest-environment happy-dom
import { applicationFor, applicationStoreOn, memoryDocumentStore, withEventAdded, type Application, type ApplicationEventKind, type ApplicationStore } from "@job-radar/core";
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

interface Invented {
  id: string;
  title: string;
  appliedOn: string;
  variantId?: string;
  sourceId?: string;
  source?: string;
  events?: [ApplicationEventKind, string][];
}

const made = ({ id, title, appliedOn, variantId, sourceId = "fakeboard", source = "Fake Board", events = [] }: Invented): Application =>
  events.reduce(
    (current, [kind, on]) => withEventAdded(current, { kind, on }),
    applicationFor({ snapshot: { id, sourceId, source, company: `Company ${id}`, title, locations: [], workModel: "unknown", remote: false }, text: "Text.", appliedOn, ...(variantId === undefined ? {} : { variantId }) }),
  );

/** The invented history of the core test: today is 2026-12-20 and the no-answer period 30 days. */
async function seeded(): Promise<ApplicationStore> {
  const store = applicationStoreOn(memoryDocumentStore());
  for (const application of [
    made({ id: "a1", title: "Backend Engineer", appliedOn: "2026-10-01", variantId: "cv-backend", events: [["acknowledged", "2026-10-03"], ["invitation", "2026-10-10"], ["interview", "2026-10-20"]] }),
    made({ id: "a2", title: "Backend Developer", appliedOn: "2026-10-05", variantId: "cv-backend", events: [["rejection", "2026-10-15"]] }),
    made({ id: "a3", title: "Backend Engineer", appliedOn: "2026-10-10", variantId: "cv-backend" }),
    made({ id: "a4", title: "Platform Engineer", appliedOn: "2026-12-10", variantId: "cv-platform", sourceId: "otherboard", source: "Other Board" }),
    made({ id: "a5", title: "Platform Engineer", appliedOn: "2026-10-15", variantId: "cv-platform", sourceId: "otherboard", source: "Other Board", events: [["invitation", "2026-10-25"]] }),
    made({ id: "a6", title: "Gardener", appliedOn: "2026-11-01", sourceId: "backfill", source: "", events: [["acknowledged", "2026-11-05"], ["rejection", "2026-11-20"]] }),
    made({ id: "a7", title: "Platform Engineer", appliedOn: "2026-11-20", sourceId: "otherboard", source: "Other Board" }),
  ]) await store.create(application);
  return store;
}

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

async function mount(applicationStore: ApplicationStore, messages = en, settings: Record<string, unknown> = {}): Promise<HTMLElement> {
  window.history.replaceState(null, "", "/?page=applications");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, markView: "all", filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true, ...settings }) });
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} applicationStore={applicationStore} now={() => NOW} />, container);
  await vi.waitFor(() => expect(container?.querySelector(".application-statistics, .application-log .empty")).not.toBeNull());
  return container;
}

const section = (root: HTMLElement, grouping: string) => root.querySelector<HTMLElement>(`.application-statistics [data-grouping="${grouping}"]`);
const rowOf = (root: HTMLElement, grouping: string, group: string) => section(root, grouping)?.querySelector<HTMLElement>(`tr[data-group="${group}"]`);
const cellsOf = (row: HTMLElement | null | undefined) => [...(row?.querySelectorAll("th, td") ?? [])].map((cell) => cell.textContent?.trim().replace(/\s/g, " "));

describe("the statistics section of the application log", () => {
  it("shows every rate with the counts behind it, the median time and the pending applications", async () => {
    const root = await mount(await seeded());
    // Group, applications, answer rate, invitation rate, median time to answer, pending.
    expect(cellsOf(rowOf(root, "variant", "cv-backend"))).toEqual(["cv-backend (thin)", "3", "66.7% (2 of 3)", "33.3% (1 of 3)", "6 days", "0"]);
    expect(cellsOf(rowOf(root, "variant", "cv-platform"))).toEqual(["cv-platform (thin)", "2", "100% (1 of 1)", "100% (1 of 1)", "10 days", "1"]);
    expect(cellsOf(rowOf(root, "role", "platform-devops"))).toEqual(["Platform and DevOps (thin)", "3", "100% (1 of 1)", "100% (1 of 1)", "10 days", "2"]);
    expect(cellsOf(rowOf(root, "source", "otherboard"))).toEqual(["Other Board (thin)", "3", "100% (1 of 1)", "100% (1 of 1)", "10 days", "2"]);
  });

  it("puts applications without a variant, role preset or known source into explicit none groups", async () => {
    const root = await mount(await seeded());
    expect(cellsOf(rowOf(root, "variant", "none"))).toEqual(["None (thin)", "2", "100% (1 of 1)", "0% (0 of 1)", "4 days", "1"]);
    expect(cellsOf(rowOf(root, "role", "none"))).toEqual(["None (thin)", "1", "100% (1 of 1)", "0% (0 of 1)", "4 days", "0"]);
    expect(cellsOf(rowOf(root, "source", "none"))).toEqual(["None (thin)", "1", "100% (1 of 1)", "0% (0 of 1)", "4 days", "0"]);
  });

  it("marks only thin groups, and explains what pending, no answer and overdue mean", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    for (let index = 0; index < 5; index += 1) await store.create(made({ id: `s${index}`, title: "Backend Engineer", appliedOn: "2026-10-01", variantId: "cv-backend" }));
    await store.create(made({ id: "t1", title: "Backend Engineer", appliedOn: "2026-10-01", variantId: "cv-thin" }));
    const root = await mount(store);
    expect(rowOf(root, "variant", "cv-backend")?.getAttribute("data-thin")).toBeNull();
    expect(cellsOf(rowOf(root, "variant", "cv-backend"))).toEqual(["cv-backend", "5", "0% (0 of 5)", "0% (0 of 5)", "–", "0"]);
    expect(rowOf(root, "variant", "cv-thin")?.getAttribute("data-thin")).toBe("true");
    const note = root.querySelector(".application-statistics")?.textContent ?? "";
    expect(note).toContain("without AI");
    expect(note).toContain("pending until it is 30 days old");
    expect(note).toContain('"Thin" marks groups with fewer than 5 rated applications');
  });

  it("shows a dash instead of a rate where every application is pending", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    await store.create(made({ id: "p1", title: "Backend Engineer", appliedOn: "2026-12-15", variantId: "cv-backend" }));
    const root = await mount(store);
    expect(cellsOf(rowOf(root, "variant", "cv-backend"))).toEqual(["cv-backend (thin)", "1", "– (0 of 0)", "– (0 of 0)", "–", "1"]);
  });

  it("follows the no-answer period of the settings", async () => {
    const store = applicationStoreOn(memoryDocumentStore());
    await store.create(made({ id: "q1", title: "Backend Engineer", appliedOn: "2026-11-01", variantId: "cv-backend" }));
    expect(cellsOf(rowOf(await mount(store), "variant", "cv-backend"))[2]).toBe("0% (0 of 1)");
    render(null, container as HTMLElement);
    container?.remove();
    const longer = await mount(store, en, { noAnswerDays: 60 });
    expect(cellsOf(rowOf(longer, "variant", "cv-backend"))[2]).toBe("– (0 of 0)");
  });

  it("is not shown without applications", async () => {
    const root = await mount(applicationStoreOn(memoryDocumentStore()));
    expect(root.querySelector(".application-statistics")).toBeNull();
  });

  it("reads in German", async () => {
    const root = await mount(await seeded(), de);
    expect(root.querySelector(".application-statistics h3")?.textContent).toBe("Statistik");
    expect(cellsOf(rowOf(root, "variant", "cv-backend"))).toEqual(["cv-backend (dünn)", "3", "66,7 % (2 von 3)", "33,3 % (1 von 3)", "6 Tage", "0"]);
    expect(cellsOf(rowOf(root, "variant", "none"))[0]).toBe("Keine (dünn)");
  });
});
