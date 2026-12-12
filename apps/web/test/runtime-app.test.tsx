// @vitest-environment happy-dom
import { applicationStoreOn, memoryCacheStore, memoryDocumentStore, type ApplicationStore } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClaudeRuntime } from "../src/artifact-api.js";
import { RuntimeApp } from "../src/components/RuntimeApp.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeClaude, fakeDb, fakeInstalledDesktop, fakeUser } from "./support/fake-artifact.js";
import { fakeCurl, option } from "./support/fake-curl.js";
import { boardBody, fakeBoard } from "./support/fake-plugins.js";
import { keyedAggregator } from "./support/keyed-plugin.js";
import { memoryStorage } from "./support/memory-storage.js";
import { snapshotFileText } from "./support/snapshot-file.js";

const VIEWER = "viewer-a1";
const NOW = Date.parse("2026-12-06T12:00:00.000Z");
const plugins = [fakeBoard("fakeboard", "Fake Board"), keyedAggregator("closedagg", "Closed Aggregator", { cors: false })];
const starterCompanies = [{ system: "fakeboard", slug: "acme", name: "Acme Widgets" }];

let container: HTMLElement | undefined;

/** Renders the app as `main.tsx` does, with jobs from anywhere shown and the setup assistant already done. */
function mount(claude: ClaudeRuntime | undefined, fetch?: typeof globalThis.fetch, applicationStore?: ApplicationStore): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
  });
  render(
    <RuntimeApp
      claude={claude}
      storage={storage}
      plugins={plugins}
      starterCompanies={starterCompanies}
      cacheStore={memoryCacheStore()}
      languages={["en"]}
      now={() => NOW}
      {...(fetch ? { fetch } : {})}
      {...(applicationStore ? { applicationStore } : {})}
    />,
    container,
  );
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
});

function titles(root: HTMLElement): string[] {
  return [...root.querySelectorAll("tbody tr")].map((row) => row.querySelector(".title .name")?.textContent ?? "");
}

function button(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll("button")].find((item) => item.textContent?.trim().startsWith(text));
}

function openFile(root: HTMLElement, text: string): void {
  const input = root.querySelector<HTMLInputElement>(".snapshot-bar input[type=file]");
  if (!input) throw new Error("no snapshot input");
  Object.defineProperty(input, "files", { value: [new File([text], "snapshot.json", { type: "application/json" })], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("the app where it runs", () => {
  it("in a browser outside claude.ai queries the sources live with fetch", async () => {
    const fetch = vi.fn(async () => new Response(boardBody([{ id: "f1", title: "Fetched Engineer" }]), { status: 200 }));
    const root = mount(undefined, fetch);

    await vi.waitFor(() => expect(titles(root)).toEqual(["Fetched Engineer"]));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".snapshot-bar")).toBeNull();
    expect(root.querySelector('.sidebar [data-source="closedagg"]')?.getAttribute("title")).toBe("Closed Aggregator: not available in the browser");
  });

  it("in the artifact's browser view shows a snapshot file the user opens, and keeps marks in the artifact's database", async () => {
    const db = fakeDb();
    const root = mount(fakeClaude({ desktop: {}, db, user: fakeUser(VIEWER) }));

    await vi.waitFor(() => expect(root.querySelector(".snapshot-bar")?.textContent).toContain("Live queries need this artifact installed as an app"));
    expect(button(root, "Settings")).toBeUndefined();
    openFile(root, snapshotFileText("2026-12-06T09:00:00.000Z"));

    await vi.waitFor(() => expect(titles(root)).toEqual(["Site Reliability Engineer", "Data Engineer"]));
    expect(root.textContent).toContain("Snapshot taken 3 hours ago.");
    // The snapshot shows in the sidebar layout: the snapshot controls sit under the top bar, and the data's age is the snapshot's.
    expect(root.querySelector(".sidebar")).not.toBeNull();
    expect(root.querySelector(".top-bar .age")?.textContent).toBe("updated 3 hours ago");
    expect(root.querySelector(".top-bar + .snapshot-bar")).not.toBeNull();
    root.querySelector<HTMLButtonElement>('button[aria-label="Mark interesting: Data Engineer at Globex"]')?.click();
    await vi.waitFor(() => expect([...db.documents.keys()]).toEqual([`data/users/${VIEWER}/job-radar/marks/closedagg:s2`]));
  });

  it("in the artifact marks a posting applied as before and creates no application, whatever store the page offers", async () => {
    const db = fakeDb();
    const applications = applicationStoreOn(memoryDocumentStore());
    const root = mount(fakeClaude({ desktop: {}, db, user: fakeUser(VIEWER) }), undefined, applications);
    await vi.waitFor(() => expect(root.querySelector(".snapshot-bar")).not.toBeNull());
    openFile(root, snapshotFileText("2026-12-06T09:00:00.000Z"));
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));
    root.querySelector<HTMLButtonElement>('button[aria-label="Mark applied: Data Engineer at Globex"]')?.click();
    await vi.waitFor(() => expect([...db.documents.keys()]).toEqual([`data/users/${VIEWER}/job-radar/marks/closedagg:s2`]));
    expect(await applications.list()).toEqual([]);
  });

  it("suggests companies from the snapshot only, and says when none matches", async () => {
    const root = mount(fakeClaude({ desktop: {}, db: fakeDb(), user: fakeUser(VIEWER) }));
    await vi.waitFor(() => expect(root.querySelector(".snapshot-bar")).not.toBeNull());
    openFile(root, snapshotFileText());
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));
    act(() => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
    const field = root.querySelector<HTMLInputElement>('.filter-card input[role="combobox"]');
    if (!field) throw new Error("no company field");
    const type = (text: string) =>
      act(() => {
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });

    type("glo");
    expect([...root.querySelectorAll('.filter-card [role="option"] .name')].map((name) => name.textContent)).toEqual(["Globex"]);

    type("Umbrella");
    expect(root.querySelectorAll('.filter-card [role="option"]')).toHaveLength(0);
    expect(root.querySelector(".filter-card .company-field")?.textContent).toContain('No loaded jobs from "Umbrella".');
  });

  it("says why a snapshot file cannot be shown", async () => {
    const root = mount(fakeClaude({ desktop: {} }));
    await vi.waitFor(() => expect(root.querySelector(".snapshot-bar")).not.toBeNull());

    openFile(root, "{ not json");

    await vi.waitFor(() => expect(root.querySelector(".snapshot-bar [role=alert]")?.textContent).toBe("The file cannot be shown: The snapshot file cannot be read: it is not JSON"));
  });

  it("in the installed desktop app asks for full access on a click, then queries every source through curl", async () => {
    const curl = fakeCurl((call) => ({ status: 200, body: boardBody([{ id: "c1", title: `Curl Engineer via ${String(option(call, "url"))}` }]) }));
    const desktop = fakeInstalledDesktop(curl, "prompt", () => "granted");
    const root = mount(fakeClaude({ desktop, db: fakeDb(), user: fakeUser(VIEWER) }));

    await vi.waitFor(() => expect(button(root, "Allow live queries")).toBeDefined());
    expect(curl.calls).toEqual([]);
    button(root, "Allow live queries")?.click();

    await vi.waitFor(() => expect(titles(root)).toEqual(["Curl Engineer via https://fakeboard.invalid/acme"]));
    expect(desktop.requested).toBe(1);
    expect(root.querySelector(".snapshot-bar")).toBeNull();
    // Through curl a source without CORS is no longer "not available in the browser".
    expect(root.textContent).not.toContain("not available in the browser");
  });
});
