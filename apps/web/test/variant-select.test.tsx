// @vitest-environment happy-dom
import { jobSummary, parseProfile, PROFILE_SCHEMA_VERSION, REGIONS, type Profile, type ProfileStore, type ProfileVariant, type RunResult } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { indexedDbProfileStore } from "../src/indexeddb-profile-store.js";
import { radarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];

/** Invented jobs: a hybrid backend job in Berlin, an on-site analyst job in Vienna and a remote design job in Zurich. */
const result: RunResult = {
  jobs: [
    jobSummary({ source: "fakeboard", nativeId: "a1", company: "Acme Widgets", title: "Backend Engineer", url: "https://fakeboard.invalid/a1", locations: ["Berlin"], workModel: "Hybrid", postedAt: "2026-11-30" }),
    jobSummary({ source: "fakeboard", nativeId: "b1", company: "Globex", title: "Data Analyst", url: "https://fakeboard.invalid/b1", locations: ["Vienna"], workModel: "OnSite", postedAt: "2026-12-03" }),
    jobSummary({ source: "fakeboard", nativeId: "c1", company: "Initech", title: "Product Designer", url: "https://fakeboard.invalid/c1", locations: ["Zurich"], workModel: "Remote", postedAt: "2026-11-25" }),
  ],
  sources: [],
};

const berlinBackend: ProfileVariant = {
  id: "berlin-backend",
  label: "Backend in Germany",
  targetRole: "Backend Engineer",
  rolePresets: ["backend", "my-own-preset"],
  skillWeights: [],
  conditions: { regions: ["germany"], workModels: ["hybrid"], minimumSalary: { amount: 70000, currency: "EUR", period: "year" }, hours: { partTime: true } },
  factIds: [],
};
// Only wishes the filters have no control for.
const salaryOnly: ProfileVariant = {
  id: "salary-only",
  label: "Salary only",
  targetRole: "Anything",
  rolePresets: [],
  skillWeights: [],
  conditions: { minimumSalary: { amount: 50000, currency: "EUR", period: "year" }, languagesOfWork: ["en"], employmentTypes: ["contract"] },
  factIds: [],
};

const profile: Profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "variant-select-tests",
  profileVersion: 1,
  master: { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] },
  variants: [berlinBackend, salaryOnly],
});

let container: HTMLElement | undefined;

async function mount(store: ProfileStore, storage: KeyValueStore, messages: Messages): Promise<HTMLElement> {
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(<App load={async () => radarView(plugins, result)} messages={messages} storage={storage} markStore={memoryMarkStore()} plugins={plugins} profileStore={store} now={() => Date.UTC(2026, 11, 6, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
  await vi.waitFor(() => expect(container?.querySelector("[data-variant]")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const titles = (root: HTMLElement) => [...root.querySelectorAll("tbody tr")].map((row) => row.querySelector(".title .name")?.textContent ?? "");
const chips = (root: HTMLElement) => [...root.querySelectorAll(".active-filters button")].map((chip) => chip.textContent?.replace(" ×", "") ?? "");
const variantButton = (root: HTMLElement, id: string) => root.querySelector<HTMLButtonElement>(`.sidebar [data-variant="${id}"]`)!;
const selected = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".sidebar [data-variant][aria-pressed=true]")].map((button) => button.dataset["variant"]);
const click = (button: HTMLElement) => act(() => button.click());

async function seeded() {
  const store = indexedDbProfileStore(new IDBFactory());
  const saved = await store.save(profile);
  return { store, saved };
}

const anywhere = () => memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) });

describe.each([
  ["English", en],
  ["German", de],
] as const)("selecting a role variant in %s", (_language, messages) => {
  it("lists the variants in the sidebar with none selected", async () => {
    const { store } = await seeded();
    const root = await mount(store, anywhere(), messages);

    expect([...root.querySelectorAll(".sidebar [data-variant]")].map((button) => button.querySelector(".label")?.textContent)).toEqual([berlinBackend.label, salaryOnly.label]);
    expect(selected(root)).toEqual([]);
    expect(titles(root)).toHaveLength(3);
  });

  it("changes the list and the filter chips to match the variant, and shows it as active", async () => {
    const { store } = await seeded();
    const root = await mount(store, anywhere(), messages);

    click(variantButton(root, "berlin-backend"));

    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer"]));
    expect(selected(root)).toEqual(["berlin-backend"]);
    const filters = messages.filters;
    expect(chips(root)).toEqual([`${filters.region}: ${messages.regionLabel({ id: "germany", label: "Germany", places: [] })}`, `${filters.workModel}: ${messages.workModels.hybrid}`, `${filters.roles}: ${messages.roleLabel({ id: "backend", label: "Backend", titlePatterns: [], searchTerms: [] })}`]);
  });

  it("leaves the stored variant as it was when a filter is changed by hand afterwards", async () => {
    const { store, saved } = await seeded();
    const root = await mount(store, anywhere(), messages);
    click(variantButton(root, "berlin-backend"));
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer"]));

    // Remove the work model chip, then the region chip.
    click(root.querySelectorAll<HTMLElement>(".active-filters button")[1]!);
    click(root.querySelectorAll<HTMLElement>(".active-filters button")[0]!);

    await vi.waitFor(() => expect(chips(root)).toHaveLength(1));
    expect(selected(root)).toEqual(["berlin-backend"]);
    expect(await store.load()).toEqual(saved);
  });

  it("ignores conditions that have no matching filter without an error", async () => {
    const { store, saved } = await seeded();
    const root = await mount(store, memoryStorage(), messages);

    click(variantButton(root, "salary-only"));

    await vi.waitFor(() => expect(selected(root)).toEqual(["salary-only"]));
    // No usable region wish: the default region filter stays.
    expect(chips(root)).toEqual([`${messages.filters.region}: ${messages.regionLabel(REGIONS.find(({ id }) => id === "dach-or-remote")!)}`]);
    expect(root.querySelector("[role=alert]")).toBeNull();
    expect(await store.load()).toEqual(saved);
  });

  it("is kept with the other view settings and is still selected after a reload", async () => {
    const { store } = await seeded();
    const storage = anywhere();
    const first = await mount(store, storage, messages);
    click(variantButton(first, "berlin-backend"));
    await vi.waitFor(() => expect(titles(first)).toEqual(["Backend Engineer"]));

    const reloaded = await mount(store, storage, messages);

    expect(selected(reloaded)).toEqual(["berlin-backend"]);
    expect(titles(reloaded)).toEqual(["Backend Engineer"]);
  });

  it("presets the filters again when the selected variant is chosen again, and a reset deselects it", async () => {
    const { store } = await seeded();
    const root = await mount(store, anywhere(), messages);
    click(variantButton(root, "berlin-backend"));
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer"]));
    click(root.querySelectorAll<HTMLElement>(".active-filters button")[2]!);
    await vi.waitFor(() => expect(chips(root)).toHaveLength(2));

    click(variantButton(root, "berlin-backend"));

    await vi.waitFor(() => expect(chips(root)).toHaveLength(3));
    expect(selected(root)).toEqual(["berlin-backend"]);

    click(root.querySelector<HTMLElement>(`button[aria-label="${messages.layout.filtersButton(3)}"]`)!);
    click([...root.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === messages.filters.reset)!);

    await vi.waitFor(() => expect(selected(root)).toEqual([]));
    expect(titles(root)).toHaveLength(3);
  });

  it("shows no variant that is not in the profile any more", async () => {
    const { store } = await seeded();
    const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" }, variantId: "deleted-long-ago" }) });
    const root = await mount(store, storage, messages);

    expect(selected(root)).toEqual([]);
    // The id is dropped from the stored settings once the profile is known, so a later variant with that id starts unselected.
    await vi.waitFor(() => expect(JSON.parse(storage.getItem(VIEW_STORAGE_KEY) ?? "{}")).not.toHaveProperty("variantId"));
  });
});
