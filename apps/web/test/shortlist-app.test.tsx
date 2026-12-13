// @vitest-environment happy-dom
import { defaultAiTaskSettings, jobSummary, memoryRerankCache, memoryVectorStore, parseProfile, PROFILE_SCHEMA_VERSION, type Profile, type ProfileVariant, type RunResult } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { en } from "../src/i18n/en.js";
import { indexedDbProfileStore, indexedDbShortlistStore } from "../src/indexeddb-profile-store.js";
import { radarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];

/** Invented jobs. */
const result: RunResult = {
  jobs: [
    jobSummary({ source: "fakeboard", nativeId: "a1", company: "Quillfeather Example GmbH", title: "Backend Engineer", url: "https://fakeboard.invalid/a1", locations: ["Berlin"], workModel: "Remote" }),
    jobSummary({ source: "fakeboard", nativeId: "b1", company: "Marblefield Example AG", title: "Line Cook", url: "https://fakeboard.invalid/b1", locations: ["Vienna"], workModel: "Remote" }),
  ],
  sources: [],
};

const variant = (id: string, label: string, targetRole: string): ProfileVariant => ({ id, label, targetRole, rolePresets: [], skillWeights: [], conditions: {}, factIds: [] });

const profile: Profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "shortlist-app-tests",
  profileVersion: 1,
  master: { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] },
  variants: [variant("backend", "Backend", "Backend Engineer"), variant("cook", "Cook", "Line Cook")],
});

let container: HTMLElement | undefined;

// The embedding task is off and the reranking task has no provider, so a run is local and deterministic.
const settings = () => {
  const tasks = defaultAiTaskSettings();
  return memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [AI_TASKS_STORAGE_KEY]: JSON.stringify({ ...tasks, embedding: { ...tasks.embedding, enabled: false } }),
  });
};

async function mount(factory: IDBFactory) {
  const store = indexedDbProfileStore(factory);
  if (!(await store.load())) await store.save(profile);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  const load = vi.fn(async () => radarView(plugins, result));
  render(
    <App load={load} messages={en} storage={settings()} markStore={memoryMarkStore()} plugins={plugins} profileStore={store} shortlistStore={indexedDbShortlistStore(factory)} vectorStore={memoryVectorStore()} rerankCache={memoryRerankCache()} now={() => Date.UTC(2026, 11, 13, 12)} />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
  await vi.waitFor(() => expect(container?.querySelector("[data-variant]")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const nav = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.sidebar [data-nav="shortlist"]')!;
const variantButton = (root: HTMLElement, id: string) => root.querySelector<HTMLButtonElement>(`.sidebar [data-variant="${id}"]`)!;
const click = (button: HTMLElement) => act(() => button.click());

describe("the shortlist in the app", () => {
  it("offers the shortlist next to the role variants and computes nothing until the button is pressed", async () => {
    const root = await mount(new IDBFactory());
    expect(nav(root).textContent).toContain(en.shortlist.title);
    expect(root.querySelector(".shortlist")).toBeNull();
    click(variantButton(root, "backend"));
    click(nav(root));
    await vi.waitFor(() => expect(root.querySelector(".shortlist")).not.toBeNull());
    expect(root.querySelector("h2")?.textContent).toBe(en.shortlist.heading("Backend"));
    expect(nav(root).getAttribute("aria-pressed")).toBe("true");
    await vi.waitFor(() => expect(root.querySelector('[data-part="empty"]')).not.toBeNull());
    expect(root.querySelector("table")).toBeNull();
  });

  it("asks for a role variant when none is chosen", async () => {
    const root = await mount(new IDBFactory());
    click(nav(root));
    await vi.waitFor(() => expect(root.querySelector('[data-part="choose-variant"]')?.textContent).toBe(en.shortlist.chooseVariant));
  });

  it("computes the list of the chosen variant, keeps it for the next visit and never mixes variants", async () => {
    const factory = new IDBFactory();
    const root = await mount(factory);
    click(variantButton(root, "backend"));
    click(nav(root));
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="compute-shortlist"]')?.disabled).toBe(false));
    click(root.querySelector<HTMLButtonElement>('[data-action="compute-shortlist"]')!);
    await vi.waitFor(() => expect(root.querySelectorAll(".shortlist tbody tr")).toHaveLength(2));
    expect(root.querySelector(".shortlist tbody tr .title")?.textContent).toContain("Backend Engineer");

    // Another variant has its own list, which is empty.
    click(variantButton(root, "cook"));
    await vi.waitFor(() => expect(root.querySelector("h2")?.textContent).toBe(en.shortlist.heading("Cook")));
    await vi.waitFor(() => expect(root.querySelector('[data-part="empty"]')).not.toBeNull());
    expect(root.querySelector(".shortlist tbody tr")).toBeNull();

    // The next visit finds the first list without a run.
    render(null, container!);
    const next = await mount(factory);
    click(variantButton(next, "backend"));
    click(nav(next));
    await vi.waitFor(() => expect(next.querySelectorAll(".shortlist tbody tr")).toHaveLength(2));
    expect(next.querySelector('[data-action="compute-shortlist"]')?.textContent).toBe(en.shortlist.computeAgain);
  });

  it("opens a listed posting in the detail view and returns to the shortlist", async () => {
    const root = await mount(new IDBFactory());
    click(variantButton(root, "backend"));
    click(nav(root));
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="compute-shortlist"]')?.disabled).toBe(false));
    click(root.querySelector<HTMLButtonElement>('[data-action="compute-shortlist"]')!);
    await vi.waitFor(() => expect(root.querySelectorAll(".shortlist tbody tr")).toHaveLength(2));
    click(root.querySelector<HTMLButtonElement>('[data-action="open-posting"]')!);
    // The list stays mounted behind the detail page, so that the page can step through its rows.
    await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
    expect(root.querySelector(".shortlist")?.parentElement?.hidden).toBe(true);
    expect(root.querySelector(".detail h2")?.textContent).toBe("Backend Engineer");
  });
});
