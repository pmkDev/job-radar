// @vitest-environment happy-dom
import { labelStoreOn, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type LabelStore, type ProfileStore, type ProfileVariant } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import type { RadarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

const backend = jobRow({ id: "fakeboard:b1", title: "Backend Engineer", locations: ["Berlin"], workModel: "hybrid", postedOn: "2026-11-30", url: "https://fakeboard.invalid/acme/b1" });
const analyst = jobRow({ id: "fakeboard:a1", company: "Globex", title: "Data Analyst", url: "https://fakeboard.invalid/globex/a1" });
const view: RadarView = { rows: [backend, analyst], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 2 }] };

const variant = (id: string, label: string): ProfileVariant => ({ id, label, targetRole: `Role ${id}`, rolePresets: [], skillWeights: [], conditions: {}, factIds: [] });
const first = variant("platform", "Platform engineering");
const second = variant("data", "Data engineering");

/** An invented profile with two role variants. */
const example = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "rating-tests",
  profileVersion: 1,
  master: { positions: [{ id: "pos-lead", title: "Lead", company: "Beispiel Software GmbH", start: "2021-03", achievements: ["Built a small platform team"] }], skills: [], languages: [], education: [], certifications: [], contact: [] },
  variants: [first, second],
});

const NOW = Date.UTC(2026, 11, 6, 12);

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

interface Options {
  labelStore?: LabelStore;
  markStore?: ReturnType<typeof memoryMarkStore>;
  /** Without it the app has no way to load full texts, as in the snapshot view. */
  loadText?: ((id: string) => Promise<string>) | undefined;
  /** The variant the user chose in the sidebar; none by default. */
  variantId?: string;
  profile?: boolean;
  now?: number;
  messages?: typeof en;
}

const defaultText = async (id: string) => `Full text of ${id}`;

async function mount(options: Options = {}): Promise<HTMLElement> {
  const { labelStore = labelStoreOn(memoryDocumentStore()), markStore = memoryMarkStore(), variantId, profile = true, now = NOW, messages = en } = options;
  // An explicit `loadText: undefined` means no way to load a text; leaving it out means the default one.
  const loadText = "loadText" in options ? options.loadText : defaultText;
  // A reload starts on the list, not on the posting that was open.
  window.history.replaceState(null, "", "/");
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" }, ...(variantId ? { variantId } : {}) }) });
  const profileStore: ProfileStore = profileStoreOn(memoryDocumentStore());
  if (profile) await profileStore.save(example);
  render(<App load={async () => view} messages={messages} storage={storage} markStore={markStore} labelStore={labelStore} {...(profile ? { profileStore } : {})} {...(loadText ? { loadText } : {})} now={() => now} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return container;
}

const rowOf = (root: HTMLElement, title: string) => {
  const row = [...root.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector(".name")?.textContent === title);
  if (!row) throw new Error(`No row for ${title}`);
  return row;
};
const rateButton = (scope: ParentNode, rating: number, variantId = first.id) => scope.querySelector<HTMLButtonElement>(`.rating[data-variant="${variantId}"] button[data-rating="${rating}"]`);
const pressed = (scope: ParentNode, variantId = first.id) => [...scope.querySelectorAll(`.rating[data-variant="${variantId}"] button[data-rating]`)].filter((button) => button.getAttribute("aria-pressed") === "true").map((button) => button.getAttribute("data-rating"));
const openDetail = async (root: HTMLElement, title: string) => {
  act(() => rowOf(root, title).click());
  await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
};

describe("rating in the list", () => {
  it("saves a label with the posting's fields and full text for the chosen variant, and shows it again after a reload", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const root = await mount({ labelStore, variantId: first.id });
    expect(pressed(rowOf(root, "Backend Engineer"))).toEqual([]);

    act(() => rateButton(rowOf(root, "Backend Engineer"), 2)?.click());

    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["2"]));
    const [label] = await labelStore.list();
    expect(label).toMatchObject({
      variantId: first.id,
      rating: 2,
      ratedOn: "2026-12-06",
      snapshot: { id: "fakeboard:b1", company: "Acme Widgets", title: "Backend Engineer", locations: ["Berlin"], workModel: "hybrid", postedOn: "2026-11-30", text: "Full text of fakeboard:b1" },
    });
    expect(pressed(rowOf(root, "Data Analyst"))).toEqual([]);

    const reloaded = await mount({ labelStore, variantId: first.id });
    await vi.waitFor(() => expect(pressed(rowOf(reloaded, "Backend Engineer"))).toEqual(["2"]));
  });

  it("accepts the rating 0 as a rating of its own", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const root = await mount({ labelStore, variantId: first.id });
    act(() => rateButton(rowOf(root, "Backend Engineer"), 0)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["0"]));
    expect(await labelStore.list()).toMatchObject([{ rating: 0 }]);
  });

  it("rates for the only variant when there is one, and offers no rating when several exist and none is chosen", async () => {
    const root = await mount();
    expect(root.querySelector(".rating")).toBeNull();

    const single = memoryDocumentStore();
    const store = profileStoreOn(single);
    await store.save({ ...example, variants: [first] });
    // A profile with one variant: the list rates for it without a choice.
    container?.remove();
    container = document.createElement("div");
    document.body.append(container);
    render(<App load={async () => view} messages={en} storage={memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) })} markStore={memoryMarkStore()} labelStore={labelStoreOn(memoryDocumentStore())} profileStore={store} now={() => NOW} />, container);
    await vi.waitFor(() => expect(container?.querySelector(`tbody .rating[data-variant="${first.id}"]`)).not.toBeNull());
  });

  it("names the buttons after the posting and the variant, in the user's language", async () => {
    const root = await mount({ variantId: first.id, messages: de });
    expect(rateButton(rowOf(root, "Backend Engineer"), 3)?.getAttribute("aria-label")).toBe(`3 vergeben für ${first.label}: Backend Engineer bei Acme Widgets`);
  });
});

describe("rating in the detail view", () => {
  it("rates per variant, independently, and shows each rating again after a reload", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const root = await mount({ labelStore });
    await openDetail(root, "Backend Engineer");
    await vi.waitFor(() => expect(root.querySelector(".posting-text, .detail-note")).not.toBeNull());

    act(() => rateButton(root, 3, first.id)?.click());
    await vi.waitFor(() => expect(pressed(root, first.id)).toEqual(["3"]));
    act(() => rateButton(root, 1, second.id)?.click());
    await vi.waitFor(() => expect(pressed(root, second.id)).toEqual(["1"]));

    expect(pressed(root, first.id)).toEqual(["3"]);
    const labels = await labelStore.list();
    expect(labels.map(({ variantId, rating }) => [variantId, rating]).sort()).toEqual([[first.id, 3], [second.id, 1]].sort());

    const reloaded = await mount({ labelStore });
    await openDetail(reloaded, "Backend Engineer");
    await vi.waitFor(() => expect(pressed(reloaded, first.id)).toEqual(["3"]));
    expect(pressed(reloaded, second.id)).toEqual(["1"]);
  });

  it("freezes the full text the page has loaded", async () => {
    const loadText = vi.fn(async (id: string) => `Text of ${id}`);
    const labelStore = labelStoreOn(memoryDocumentStore());
    const root = await mount({ labelStore, loadText });
    await openDetail(root, "Backend Engineer");
    await vi.waitFor(() => expect(root.querySelector(".posting-text")).not.toBeNull());
    act(() => rateButton(root, 2)?.click());
    await vi.waitFor(() => expect(pressed(root)).toEqual(["2"]));
    expect(await labelStore.list()).toMatchObject([{ snapshot: { text: "Text of fakeboard:b1" } }]);
    expect(loadText).toHaveBeenCalledTimes(1);
  });

  it("says so when the profile has no variant", async () => {
    const root = await mount({ profile: false });
    await openDetail(root, "Backend Engineer");
    expect(root.querySelector(".detail-card")?.textContent).toContain(en.ratings.noVariants);
  });
});

describe("changing and removing a rating", () => {
  it("updates the rating and the date and keeps the first snapshot, without loading the text again", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const loadText = vi.fn(async () => "The first text");
    const root = await mount({ labelStore, loadText, variantId: first.id });
    act(() => rateButton(rowOf(root, "Backend Engineer"), 1)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["1"]));

    loadText.mockResolvedValue("A later text");
    const later = await mount({ labelStore, loadText, variantId: first.id, now: Date.UTC(2026, 11, 20, 12) });
    await vi.waitFor(() => expect(pressed(rowOf(later, "Backend Engineer"))).toEqual(["1"]));
    act(() => rateButton(rowOf(later, "Backend Engineer"), 3)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(later, "Backend Engineer"))).toEqual(["3"]));

    expect(await labelStore.list()).toMatchObject([{ rating: 3, ratedOn: "2026-12-20", snapshot: { text: "The first text" } }]);
    expect(loadText).toHaveBeenCalledTimes(1);
  });

  it("removes a rating, also from the store", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const root = await mount({ labelStore, variantId: first.id });
    act(() => rateButton(rowOf(root, "Backend Engineer"), 2)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["2"]));

    act(() => rowOf(root, "Backend Engineer").querySelector<HTMLButtonElement>("button.rate-remove")?.click());

    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual([]));
    expect(await labelStore.list()).toEqual([]);
    expect(rowOf(root, "Backend Engineer").querySelector("button.rate-remove")).toBeNull();
  });
});

describe("a rating that cannot be saved", () => {
  it("disables a first rating where the full text cannot be loaded, as in the snapshot view", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const root = await mount({ labelStore, loadText: undefined, variantId: first.id });

    const button = rateButton(rowOf(root, "Backend Engineer"), 2);
    expect(button?.disabled).toBe(true);
    act(() => button?.click());

    expect(root.querySelector("[role=alert]")).toBeNull();
    expect(await labelStore.list()).toEqual([]);
  });

  it("still lets a stored rating be changed and removed where no text can be loaded", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const rated = await mount({ labelStore, variantId: first.id });
    act(() => rateButton(rowOf(rated, "Backend Engineer"), 1)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(rated, "Backend Engineer"))).toEqual(["1"]));

    const snapshotView = await mount({ labelStore, loadText: undefined, variantId: first.id });
    await vi.waitFor(() => expect(pressed(rowOf(snapshotView, "Backend Engineer"))).toEqual(["1"]));
    expect(rateButton(rowOf(snapshotView, "Backend Engineer"), 3)?.disabled).toBe(false);
    act(() => rateButton(rowOf(snapshotView, "Backend Engineer"), 3)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(snapshotView, "Backend Engineer"))).toEqual(["3"]));
  });

  it("saves nothing and names the reason when loading the full text fails", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const root = await mount({ labelStore, loadText: async () => Promise.reject(new Error("The source refused the request")), variantId: first.id });

    act(() => rateButton(rowOf(root, "Backend Engineer"), 2)?.click());

    await vi.waitFor(() => expect(root.querySelector("[role=alert]")?.textContent).toBe(en.ratings.textFailed("The source refused the request")));
    expect(await labelStore.list()).toEqual([]);
  });

  it("tells the user when the label cannot be stored", async () => {
    const real = labelStoreOn(memoryDocumentStore());
    const labelStore: LabelStore = { ...real, rate: async () => Promise.reject(new Error("The disk is full")) };
    const root = await mount({ labelStore, variantId: first.id });
    act(() => rateButton(rowOf(root, "Backend Engineer"), 2)?.click());
    await vi.waitFor(() => expect(root.querySelector("[role=alert]")?.textContent).toBe(en.ratings.saveFailed("The disk is full")));
    expect(pressed(rowOf(root, "Backend Engineer"))).toEqual([]);
  });

  it("skips one unreadable label, reports it, and keeps the other ratings working and the damaged one untouched", async () => {
    const documents = memoryDocumentStore();
    const labelStore = labelStoreOn(documents);
    await documents.put("x/y", { schemaVersion: 1, rating: 9 });
    const root = await mount({ labelStore, variantId: first.id });
    await vi.waitFor(() => expect(root.querySelector("[role=alert]")?.textContent).toContain("could not be read"));

    act(() => rateButton(rowOf(root, "Backend Engineer"), 2)?.click());

    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["2"]));
    expect(await documents.get("x/y")).toMatchObject({ rating: 9 });
  });

  it("offers no rating and says so when the store cannot be read at all", async () => {
    const labelStore: LabelStore = { ...labelStoreOn(memoryDocumentStore()), listReadable: async () => Promise.reject(new Error("The database is locked")) };
    const root = await mount({ labelStore, variantId: first.id });
    await vi.waitFor(() => expect(root.querySelector("[role=alert]")?.textContent).toContain("Your ratings could not be read"));
    expect(root.querySelector(".rating")).toBeNull();
  });
});

describe("quick rate and remove", () => {
  it("keeps the screen and the store in step when a rating is removed and set again before the removal finished", async () => {
    const real = labelStoreOn(memoryDocumentStore());
    const labelStore: LabelStore = {
      ...real,
      remove: async (variantId, postingId) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return real.remove(variantId, postingId);
      },
    };
    const root = await mount({ labelStore, variantId: first.id });
    act(() => rateButton(rowOf(root, "Backend Engineer"), 2)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["2"]));

    act(() => rowOf(root, "Backend Engineer").querySelector<HTMLButtonElement>("button.rate-remove")?.click());
    act(() => rateButton(rowOf(root, "Backend Engineer"), 3)?.click());

    await vi.waitFor(async () => {
      expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["3"]);
      expect(await real.list()).toMatchObject([{ rating: 3 }]);
    });
    expect(root.querySelector("[role=alert]")).toBeNull();
  });

  it("shows what the store holds after a write failed", async () => {
    const real = labelStoreOn(memoryDocumentStore());
    const labelStore: LabelStore = { ...real, remove: async () => Promise.reject(new Error("The disk is full")) };
    const root = await mount({ labelStore, variantId: first.id });
    act(() => rateButton(rowOf(root, "Backend Engineer"), 2)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["2"]));

    act(() => rowOf(root, "Backend Engineer").querySelector<HTMLButtonElement>("button.rate-remove")?.click());

    await vi.waitFor(() => expect(root.querySelector("[role=alert]")?.textContent).toBe(en.ratings.saveFailed("The disk is full")));
    expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["2"]);
  });
});

describe("marks and ratings are independent", () => {
  const markButton = (scope: ParentNode, kind: string) => scope.querySelector<HTMLButtonElement>(`button.mark[data-kind="${kind}"]`);

  it("never creates a rating when a posting is marked, hidden included", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const markStore = memoryMarkStore();
    const root = await mount({ labelStore, markStore, variantId: first.id });

    act(() => markButton(rowOf(root, "Backend Engineer"), "interesting")?.click());
    await vi.waitFor(() => expect(markStore.saved.marks).toHaveLength(1));
    act(() => markButton(rowOf(root, "Data Analyst"), "hidden")?.click());
    await vi.waitFor(() => expect(markStore.saved.marks).toHaveLength(2));

    expect(await labelStore.list()).toEqual([]);
  });

  it("never changes a mark when a posting is rated", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const markStore = memoryMarkStore();
    const root = await mount({ labelStore, markStore, variantId: first.id });

    act(() => rateButton(rowOf(root, "Backend Engineer"), 3)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["3"]));
    act(() => rateButton(rowOf(root, "Backend Engineer"), 0)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["0"]));

    expect(markStore.saved.marks).toEqual([]);
    expect(rowOf(root, "Backend Engineer").getAttribute("data-mark")).toBeNull();
  });

  it("keeps a rating when the posting is hidden afterwards", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const root = await mount({ labelStore, variantId: first.id });
    act(() => rateButton(rowOf(root, "Backend Engineer"), 2)?.click());
    await vi.waitFor(() => expect(pressed(rowOf(root, "Backend Engineer"))).toEqual(["2"]));
    act(() => markButton(rowOf(root, "Backend Engineer"), "hidden")?.click());
    await vi.waitFor(() => expect(root.querySelector("tbody")?.textContent).not.toContain("Backend Engineer"));
    expect(await labelStore.list()).toMatchObject([{ rating: 2 }]);
  });
});
