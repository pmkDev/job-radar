// @vitest-environment happy-dom
import { applicationFor, applicationStoreOn, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type Application, type ApplicationStore } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import type { Marks } from "../src/marks.js";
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

const NOW = Date.UTC(2026, 11, 6, 12);

/** An invented profile with one role variant. */
const profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "application-tests",
  profileVersion: 1,
  master: { positions: [{ id: "pos-lead", title: "Lead", company: "Beispiel Software GmbH", start: "2021-03", achievements: ["Built a small platform team"] }], skills: [], languages: [], education: [], certifications: [], contact: [] },
  variants: [{ id: "platform", label: "Platform engineering", targetRole: "Platform Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] }],
});

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

interface Options {
  applicationStore?: ApplicationStore | undefined;
  loadText?: ((id: string) => Promise<string>) | undefined;
  withProfile?: boolean;
  messages?: typeof en;
  marks?: Marks;
}

async function mount(options: Options = {}): Promise<HTMLElement> {
  const { applicationStore, withProfile = true, messages = en, marks } = options;
  // An explicit `loadText: undefined` means no way to load a text; leaving it out means the default one.
  const loadText = "loadText" in options ? options.loadText : async (id: string) => `Full text of ${id}`;
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, markView: "all", filters: { region: "" } }) });
  const profileStore = profileStoreOn(memoryDocumentStore());
  if (withProfile) await profileStore.save(profile);
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore(marks)} {...(withProfile ? { profileStore } : {})} {...(applicationStore ? { applicationStore } : {})} {...(loadText ? { loadText } : {})} now={() => NOW} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return container;
}

const appliedButton = (root: HTMLElement, title: string, company = "Acme Widgets") => {
  const button = root.querySelector<HTMLButtonElement>(`button[aria-label="Mark applied: ${title} at ${company}"]`);
  if (!button) throw new Error(`No applied button for ${title}`);
  return button;
};
const click = (button: HTMLElement | null | undefined) => act(() => button?.click());
const choice = (root: HTMLElement, name: string) => root.querySelector<HTMLButtonElement>(`[role="alertdialog"] button[data-choice="${name}"]`);

/** An application the user has already worked on: an acknowledgement came in. */
const withProgress = (): Application => {
  const fresh = applicationFor({ snapshot: { id: backend.id, sourceId: "fakeboard", source: "Fake Board", company: "Acme Widgets", title: "Backend Engineer", locations: ["Berlin"], workModel: "hybrid", remote: false }, text: "Frozen text", variantId: "platform", appliedOn: "2026-12-06" });
  return { ...fresh, events: [...fresh.events, { kind: "acknowledged", on: "2026-12-07" }] };
};

describe("marking a posting applied", () => {
  it("stores an application with the posting's fields, its full text, the active variant and the day", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    const root = await mount({ applicationStore });
    click(appliedButton(root, "Backend Engineer"));
    await vi.waitFor(async () => expect(await applicationStore.list()).toHaveLength(1));
    expect(await applicationStore.get(backend.id)).toMatchObject({
      id: backend.id,
      variantId: "platform",
      appliedOn: "2026-12-06",
      textMissing: false,
      events: [{ kind: "applied", on: "2026-12-06" }],
      snapshot: { id: backend.id, company: "Acme Widgets", title: "Backend Engineer", locations: ["Berlin"], workModel: "hybrid", postedOn: "2026-11-30", url: "https://fakeboard.invalid/acme/b1", text: "Full text of fakeboard:b1" },
    });
  });

  it("creates the application without a variant when the profile has none", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    const root = await mount({ applicationStore, withProfile: false });
    click(appliedButton(root, "Backend Engineer"));
    await vi.waitFor(async () => expect(await applicationStore.list()).toHaveLength(1));
    expect((await applicationStore.get(backend.id))?.variantId).toBeUndefined();
  });

  it("still creates the application when the text cannot be loaded, and says that the text is missing", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    const root = await mount({ applicationStore, loadText: async () => Promise.reject(new Error("offline")) });
    click(appliedButton(root, "Backend Engineer"));
    await vi.waitFor(async () => expect(await applicationStore.list()).toHaveLength(1));
    expect(await applicationStore.get(backend.id)).toMatchObject({ textMissing: true, snapshot: { title: "Backend Engineer", text: "" } });
    await vi.waitFor(() => expect(root.querySelector('[data-part="application-text-missing"]')?.textContent).toContain('The text of "Backend Engineer" could not be loaded'));
  });

  it("creates the application without a way to load texts, as in the snapshot view", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    const root = await mount({ applicationStore, loadText: undefined });
    click(appliedButton(root, "Backend Engineer"));
    await vi.waitFor(async () => expect((await applicationStore.get(backend.id))?.textMissing).toBe(true));
  });

  it("creates no application for another mark", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    const root = await mount({ applicationStore });
    click(root.querySelector<HTMLButtonElement>('button[aria-label="Mark interesting: Backend Engineer at Acme Widgets"]'));
    await vi.waitFor(() => expect(root.querySelector('button[aria-label="Mark interesting: Backend Engineer at Acme Widgets"]')?.getAttribute("aria-pressed")).toBe("true"));
    expect(await applicationStore.list()).toEqual([]);
  });

  it("works as before without an application store: the mark is set and nothing is stored", async () => {
    const root = await mount();
    click(appliedButton(root, "Backend Engineer"));
    await vi.waitFor(() => expect(appliedButton(root, "Backend Engineer").getAttribute("aria-pressed")).toBe("true"));
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("moves the application's date with the applied date", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    const root = await mount({ applicationStore });
    click(appliedButton(root, "Backend Engineer"));
    await vi.waitFor(async () => expect(await applicationStore.list()).toHaveLength(1));
    const input = root.querySelector<HTMLInputElement>(".applied-on input");
    if (!input) throw new Error("no date field");
    act(() => {
      input.value = "2026-12-04";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(async () => expect((await applicationStore.get(backend.id))?.appliedOn).toBe("2026-12-04"));
    expect((await applicationStore.get(backend.id))?.events).toEqual([{ kind: "applied", on: "2026-12-04" }]);
  });

  it("tells the user in their language when an application cannot be saved", async () => {
    const failing: ApplicationStore = { ...applicationStoreOn(memoryDocumentStore()), create: () => Promise.reject(new Error("disk full")) };
    const root = await mount({ applicationStore: failing, messages: de });
    click(root.querySelector<HTMLButtonElement>("tbody tr button[data-kind=applied]"));
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Deine Bewerbung konnte nicht gespeichert werden: disk full"));
  });
});

describe("unmarking an applied posting", () => {
  it("removes an application that holds only the application itself, together with the mark", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    const root = await mount({ applicationStore });
    click(appliedButton(root, "Backend Engineer"));
    await vi.waitFor(async () => expect(await applicationStore.list()).toHaveLength(1));
    click(appliedButton(root, "Backend Engineer"));
    await vi.waitFor(() => expect(appliedButton(root, "Backend Engineer").getAttribute("aria-pressed")).toBe("false"));
    expect(await applicationStore.list()).toEqual([]);
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("does not leave an application behind when the mark is removed at once after it was set", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    let release: (text: string) => void = () => {};
    const late = new Promise<string>((resolve) => (release = resolve));
    const root = await mount({ applicationStore, loadText: () => late });
    click(appliedButton(root, "Backend Engineer"));
    click(appliedButton(root, "Backend Engineer"));
    release("late text");
    await vi.waitFor(() => expect(appliedButton(root, "Backend Engineer").getAttribute("aria-pressed")).toBe("false"));
    expect(await applicationStore.list()).toEqual([]);
  });

  describe("with an application that has events beyond applied", () => {
    async function mountApplied() {
      const applicationStore = applicationStoreOn(memoryDocumentStore());
      await applicationStore.create(withProgress());
      const root = await mount({ applicationStore });
      // The mark itself is made through the app, which keeps the stored application.
      click(appliedButton(root, "Backend Engineer"));
      await vi.waitFor(() => expect(appliedButton(root, "Backend Engineer").getAttribute("aria-pressed")).toBe("true"));
      return { applicationStore, root };
    }

    it("asks before discarding, and changes nothing until the user answers", async () => {
      const { applicationStore, root } = await mountApplied();
      click(appliedButton(root, "Backend Engineer"));
      await vi.waitFor(() => expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain("Backend Engineer at Acme Widgets"));
      expect(appliedButton(root, "Backend Engineer").getAttribute("aria-pressed")).toBe("true");
      expect(await applicationStore.list()).toHaveLength(1);
    });

    it("keeps the application and removes the mark when the user keeps it", async () => {
      const { applicationStore, root } = await mountApplied();
      click(appliedButton(root, "Backend Engineer"));
      await vi.waitFor(() => expect(choice(root, "keep")).not.toBeNull());
      click(choice(root, "keep"));
      await vi.waitFor(() => expect(appliedButton(root, "Backend Engineer").getAttribute("aria-pressed")).toBe("false"));
      expect(await applicationStore.get(backend.id)).toEqual(withProgress());
      expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    });

    it("removes the application and the mark when the user discards it", async () => {
      const { applicationStore, root } = await mountApplied();
      click(appliedButton(root, "Backend Engineer"));
      await vi.waitFor(() => expect(choice(root, "discard")).not.toBeNull());
      click(choice(root, "discard"));
      await vi.waitFor(() => expect(appliedButton(root, "Backend Engineer").getAttribute("aria-pressed")).toBe("false"));
      expect(await applicationStore.list()).toEqual([]);
    });

    it("changes nothing when the user cancels", async () => {
      const { applicationStore, root } = await mountApplied();
      click(appliedButton(root, "Backend Engineer"));
      await vi.waitFor(() => expect(choice(root, "cancel")).not.toBeNull());
      click(choice(root, "cancel"));
      expect(root.querySelector('[role="alertdialog"]')).toBeNull();
      expect(appliedButton(root, "Backend Engineer").getAttribute("aria-pressed")).toBe("true");
      expect(await applicationStore.get(backend.id)).toEqual(withProgress());
    });

    it("moves the kept application to the new day when the posting is marked applied again", async () => {
      const applicationStore = applicationStoreOn(memoryDocumentStore());
      await applicationStore.create({ ...withProgress(), appliedOn: "2026-12-01", events: withProgress().events.map((event) => (event.kind === "applied" ? { ...event, on: "2026-12-01" } : event)) });
      const root = await mount({ applicationStore });
      click(appliedButton(root, "Backend Engineer"));
      await vi.waitFor(async () => expect((await applicationStore.get(backend.id))?.appliedOn).toBe("2026-12-06"));
      expect(await applicationStore.get(backend.id)).toEqual(withProgress());
    });

    it("queues a second question behind the first instead of replacing it", async () => {
      const { applicationStore, root } = await mountApplied();
      await applicationStore.create({ ...withProgress(), id: analyst.id, snapshot: { ...withProgress().snapshot, id: analyst.id, title: "Data Analyst", company: "Globex" } });
      click(appliedButton(root, "Data Analyst", "Globex"));
      await vi.waitFor(() => expect(appliedButton(root, "Data Analyst", "Globex").getAttribute("aria-pressed")).toBe("true"));
      click(appliedButton(root, "Backend Engineer"));
      await vi.waitFor(() => expect(choice(root, "keep")).not.toBeNull());
      click(appliedButton(root, "Data Analyst", "Globex"));
      // Let the second check run; the first question stays on screen.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain("Backend Engineer at Acme Widgets");
      click(choice(root, "keep"));
      await vi.waitFor(() => expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain("Data Analyst at Globex"));
      expect(appliedButton(root, "Backend Engineer").getAttribute("aria-pressed")).toBe("false");
      expect(appliedButton(root, "Data Analyst", "Globex").getAttribute("aria-pressed")).toBe("true");
      click(choice(root, "discard"));
      await vi.waitFor(() => expect(appliedButton(root, "Data Analyst", "Globex").getAttribute("aria-pressed")).toBe("false"));
      expect(await applicationStore.get(analyst.id)).toBeUndefined();
      expect(await applicationStore.get(backend.id)).toEqual(withProgress());
    });

    it("asks the same when another mark replaces the applied one", async () => {
      const { applicationStore, root } = await mountApplied();
      click(root.querySelector<HTMLButtonElement>('button[aria-label="Hide: Backend Engineer at Acme Widgets"], button[data-kind="hidden"]'));
      await vi.waitFor(() => expect(choice(root, "discard")).not.toBeNull());
      expect(await applicationStore.list()).toHaveLength(1);
    });
  });
});

describe("migrating existing applied marks on start", () => {
  const marks: Marks = {
    version: 1,
    marks: [
      { id: backend.id, kind: "applied", appliedOn: "2026-11-20", posting: backend },
      { id: analyst.id, kind: "interesting", posting: analyst },
    ],
  };

  it("makes an application of an existing applied mark, without text, and a second start makes no duplicate", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    await mount({ applicationStore, marks });
    await vi.waitFor(async () => expect(await applicationStore.list()).toHaveLength(1));
    expect(await applicationStore.get(backend.id)).toMatchObject({ appliedOn: "2026-11-20", textMissing: true, snapshot: { title: "Backend Engineer", text: "" } });
    render(null, container as HTMLElement);
    container?.remove();
    await mount({ applicationStore, marks });
    // Give the second start time to (not) make anything.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await applicationStore.list()).toHaveLength(1);
  });

  it("keeps an application the user already worked on", async () => {
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    await applicationStore.create(withProgress());
    await mount({ applicationStore, marks });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await applicationStore.get(backend.id)).toEqual(withProgress());
  });

  it("says so when an application cannot be read and leaves it untouched", async () => {
    const documents = memoryDocumentStore();
    const damaged = { schemaVersion: 1, id: backend.id, nonsense: true };
    await documents.put(encodeURIComponent(backend.id), damaged);
    const root = await mount({ applicationStore: applicationStoreOn(documents), marks });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("could not be migrated"));
    expect(await documents.get(encodeURIComponent(backend.id))).toEqual(damaged);
  });

  it("makes nothing without an application store, as in the claude.ai artifact", async () => {
    const root = await mount({ marks });
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });
});
