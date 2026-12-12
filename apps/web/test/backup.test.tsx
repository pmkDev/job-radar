// @vitest-environment happy-dom
import { labelStoreOn, memoryDocumentStore, parseLabelDatasetText, parseProfile, parseProfileText, PROFILE_SCHEMA_VERSION, type LabelStore, type Profile, type ProfileStore } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { LAST_EXPORT_STORAGE_KEY } from "../src/export-reminder.js";
import { indexedDbProfileStore } from "../src/indexeddb-profile-store.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { radarView } from "../src/radar.js";
import { requestPersistentStorage } from "../src/persistent-storage.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { KEY } from "./support/keyed-plugin.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 6, 12);
/** An invented profile with one fact and one variant that refers to it. */
const example = (): Profile =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "backup-tests",
    profileVersion: 1,
    master: { positions: [], skills: [{ id: "skill-ts", name: "TypeScript" }], languages: [], education: [], certifications: [], contact: [] },
    variants: [{ id: "frontend", label: "Frontend", targetRole: "Frontend Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["skill-ts"] }],
  });

/** Every mounted app, so that a dialog left open by one test never competes for focus with the next. */
const mounted: HTMLElement[] = [];
let container: HTMLElement | undefined;

interface Options {
  profileStore?: ProfileStore | undefined;
  labelStore?: LabelStore | undefined;
  storage?: KeyValueStore;
  messages?: Messages;
  now?: () => number;
  requestPersistence?: () => Promise<"granted" | "denied" | "unsupported">;
  reload?: () => void;
  noSaveFile?: boolean;
}

async function mount({ profileStore, labelStore, storage, messages = en, now = () => NOW, requestPersistence, reload, noSaveFile }: Options = {}) {
  const files: { name: string; text: string }[] = [];
  const store = storage ?? memoryStorage({ [VIEW_STORAGE_KEY]: "{}", [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
  container = document.createElement("div");
  mounted.push(container);
  document.body.append(container);
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={messages}
      storage={store}
      markStore={memoryMarkStore()}
      plugins={plugins}
      {...(noSaveFile ? {} : { saveFile: (name: string, text: string) => void files.push({ name, text }) })}
      now={now}
      {...(profileStore ? { profileStore } : {})}
      {...(labelStore ? { labelStore } : {})}
      {...(requestPersistence ? { requestPersistence } : {})}
      {...(reload ? { reload } : {})}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return { root: container, files, storage: store };
}

async function storeWithProfile(): Promise<ProfileStore> {
  const store = indexedDbProfileStore(new IDBFactory());
  await store.save(example());
  return store;
}

afterEach(() => {
  for (const root of mounted.splice(0)) {
    render(null, root);
    root.remove();
  }
  container = undefined;
});

const reminder = (root: HTMLElement) => root.querySelector<HTMLElement>(".setup-banner[role=status]");
const press = (root: HTMLElement, label: string) => act(() => [...root.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === label)!.click());
const chooseFile = async (input: HTMLInputElement, content: string) => {
  Object.defineProperty(input, "files", { value: [new File([content], "file.json")], configurable: true });
  await act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
};
const fileInput = (dialog: HTMLElement, label: string) => [...dialog.querySelectorAll("label.file-button")].find((item) => item.textContent?.trim() === label)!.querySelector("input")!;

describe("the export reminder", () => {
  it("appears when a profile is stored and nothing was ever exported", async () => {
    const { root } = await mount({ profileStore: await storeWithProfile() });

    await vi.waitFor(() => expect(reminder(root)?.textContent).toContain(en.setup.backup.reminder.never));
  });

  it("is worded in German too", async () => {
    const { root } = await mount({ profileStore: await storeWithProfile(), messages: de });

    await vi.waitFor(() => expect(reminder(root)?.textContent).toContain(de.setup.backup.reminder.never));
  });

  it("appears after 14 days without an export, and not before", async () => {
    const lastExport = NOW - 14 * DAY;
    const profileStore = await storeWithProfile();
    const storage = () => memoryStorage({ [VIEW_STORAGE_KEY]: "{}", [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }), [LAST_EXPORT_STORAGE_KEY]: String(lastExport) });

    const within = await mount({ profileStore, storage: storage(), now: () => lastExport + 14 * DAY });
    await vi.waitFor(() => expect(within.root.querySelector("tbody, .empty, .summary")).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reminder(within.root)).toBeNull();
    render(null, within.root);
    within.root.remove();

    const after = await mount({ profileStore, storage: storage(), now: () => lastExport + 15 * DAY });
    await vi.waitFor(() => expect(reminder(after.root)?.textContent).toContain(en.setup.backup.reminder.old(15)));
  });

  it("is not shown while there is no stored profile, nor without a profile store", async () => {
    const empty = await mount({ profileStore: indexedDbProfileStore(new IDBFactory()) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reminder(empty.root)).toBeNull();
    render(null, empty.root);
    empty.root.remove();

    const without = await mount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reminder(without.root)).toBeNull();
  });

  it("disappears after an export, which saves the file", async () => {
    const { root, files, storage } = await mount({ profileStore: await storeWithProfile() });
    await vi.waitFor(() => expect(reminder(root)).not.toBeNull());

    await press(root, en.setup.backup.reminder.action);

    await vi.waitFor(() => expect(reminder(root)).toBeNull());
    expect(files.map(({ name }) => name)).toEqual(["job-radar-export-2026-12-06.json"]);
    expect(storage.getItem(LAST_EXPORT_STORAGE_KEY)).toBe(String(NOW));
  });
});

describe("the export reminder when the export fails", () => {
  it("tells why on the page, not only in the settings", async () => {
    const profileStore = await storeWithProfile();
    const { root } = await mount({ profileStore, noSaveFile: true });
    await vi.waitFor(() => expect(reminder(root)).not.toBeNull());

    await press(root, en.setup.backup.reminder.action);

    await vi.waitFor(() => expect(root.querySelector('.problem[role="alert"]')?.textContent).toContain(en.setup.backup.noFiles));
    expect(reminder(root)).not.toBeNull();
  });
});

describe("persistent storage", () => {
  it("explains a denial in the settings, and the app keeps working", async () => {
    const persist = vi.fn(async () => false);
    const { root } = await mount({ requestPersistence: () => requestPersistentStorage({ persist, persisted: async () => false }) });

    const dialog = await openSettings(root, "data");

    await vi.waitFor(() => expect(dialog.textContent).toContain(en.setup.backup.storage.denied));
    expect(persist).toHaveBeenCalledOnce();
    expect(root.querySelector("h1")).not.toBeNull();
  });

  it("says that the browser keeps the data when it granted the request, in both languages", async () => {
    const granted = () => requestPersistentStorage({ persist: async () => true, persisted: async () => false });
    const english = await mount({ requestPersistence: granted });
    const englishDialog = await openSettings(english.root, "data");
    await vi.waitFor(() => expect(englishDialog.textContent).toContain(en.setup.backup.storage.granted));
    render(null, english.root);
    english.root.remove();

    const german = await mount({ requestPersistence: granted, messages: de });
    const germanDialog = await openSettings(german.root, "data", de);
    await vi.waitFor(() => expect(germanDialog.textContent).toContain(de.setup.backup.storage.granted));
  });

  it("asks nothing and shows nothing when the page gives no way to ask", async () => {
    const { root } = await mount();
    const dialog = await openSettings(root, "data");

    expect(dialog.textContent).not.toContain(en.setup.backup.storageTitle);
  });
});

describe("export and import in the settings", () => {
  it("exports all data without any key, and imports it into a new browser", async () => {
    const profileStore = await storeWithProfile();
    const original = await mount({
      profileStore,
      storage: memoryStorage({ [VIEW_STORAGE_KEY]: "{}", [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true, sources: ["fakeboard"] }), [KEYS_STORAGE_KEY]: JSON.stringify({ JOB_RADAR_FEED_API_KEY: KEY }) }),
    });
    const dialog = await openSettings(original.root, "data");
    await press(dialog, en.setup.backup.export);
    await vi.waitFor(() => expect(original.files).toHaveLength(1));
    const exported = original.files[0]!.text;
    expect(exported).not.toContain(KEY);
    render(null, original.root);
    original.root.remove();

    const reload = vi.fn();
    const freshStore = indexedDbProfileStore(new IDBFactory());
    const fresh = await mount({ profileStore: freshStore, storage: memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) }), reload });
    const target = await openSettings(fresh.root, "data");
    await chooseFile(fileInput(target, en.setup.backup.import), exported);

    await vi.waitFor(() => expect(target.textContent).toContain(en.setup.backup.imported(["profile", "settings"], []).slice(0, 12)));
    await expect(freshStore.load()).resolves.toEqual(await profileStore.load());
    expect(JSON.parse(fresh.storage.getItem(SETTINGS_STORAGE_KEY)!)).toMatchObject({ sources: ["fakeboard"] });
    // The app starts again from the restored data instead of writing its old state over it.
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reports why a damaged or newer file was not imported and keeps everything", async () => {
    const profileStore = await storeWithProfile();
    const before = await profileStore.load();
    const reload = vi.fn();
    const { root, storage } = await mount({ profileStore, reload });
    const dialog = await openSettings(root, "data");
    const settingsBefore = storage.getItem(SETTINGS_STORAGE_KEY);

    await chooseFile(fileInput(dialog, en.setup.backup.import), JSON.stringify({ format: "job-radar-export", formatVersion: 99, stores: {} }));
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("newer version"));
    await chooseFile(fileInput(dialog, en.setup.backup.import), "{ not json");
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("not valid JSON"));

    await expect(profileStore.load()).resolves.toEqual(before);
    expect(storage.getItem(SETTINGS_STORAGE_KEY)).toBe(settingsBefore);
    expect(reload).not.toHaveBeenCalled();
  });

  it("saves the profile alone in the format of the CLI's profile file and loads it again", async () => {
    const profileStore = await storeWithProfile();
    const { root, files } = await mount({ profileStore });
    const dialog = await openSettings(root, "data");

    await press(dialog, en.setup.backup.profileExport);
    await vi.waitFor(() => expect(files).toHaveLength(1));
    expect(files[0]!.name).toBe("profile.local.json");
    expect(parseProfileText(files[0]!.text)).toEqual(await profileStore.load());

    const target = indexedDbProfileStore(new IDBFactory());
    const reload = vi.fn();
    const fresh = await mount({ profileStore: target, reload });
    const freshDialog = await openSettings(fresh.root, "data");
    await chooseFile(fileInput(freshDialog, en.setup.backup.profileImport), files[0]!.text);
    await vi.waitFor(() => expect(freshDialog.textContent).toContain(en.setup.backup.profileLoaded));
    await expect(target.load()).resolves.toEqual(await profileStore.load());
    expect(reload).toHaveBeenCalledOnce();
  });

  it("does not load a damaged profile file", async () => {
    const target = indexedDbProfileStore(new IDBFactory());
    const { root } = await mount({ profileStore: target });
    const dialog = await openSettings(root, "data");

    await chooseFile(fileInput(dialog, en.setup.backup.profileImport), JSON.stringify({ ...example(), profileVersion: "three" }));

    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("profileVersion"));
    await expect(target.load()).resolves.toBeUndefined();
  });
});

/** An invented rated posting. */
const rated = (store: LabelStore, variantId = "frontend", rating: 0 | 1 | 2 | 3 = 3) =>
  store.rate({
    variantId,
    postingId: "fakeboard:p1",
    rating,
    ratedOn: "2026-12-01",
    snapshot: { id: "fakeboard:p1", sourceId: "fakeboard", source: "Fake Board", company: "Acme Widgets", title: "Platform Engineer", locations: ["Berlin"], workModel: "hybrid", remote: false, text: "Invented text." },
  });
const criteriaField = (dialog: HTMLElement) => dialog.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${en.setup.backup.criteriaLabel}"]`)!;
const typeInto = (field: HTMLTextAreaElement, value: string) =>
  act(() => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("the rating dataset in the settings", () => {
  it("exports the schema version, the labels and the criteria, and imports them into a new browser", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    await rated(labelStore);
    await labelStore.setCriteria("3 = apply today, 0 = no fit");
    const original = await mount({ labelStore });
    const dialog = await openSettings(original.root, "data");
    await press(dialog, en.setup.backup.labelsExport);
    await vi.waitFor(() => expect(original.files).toHaveLength(1));
    expect(original.files[0]!.name).toBe("job-radar-labels-2026-12-06.json");
    const exported = parseLabelDatasetText(original.files[0]!.text);
    expect(exported).toEqual(await labelStore.dataset());
    expect(exported.criteria).toBe("3 = apply today, 0 = no fit");
    render(null, original.root);
    original.root.remove();

    const target = labelStoreOn(memoryDocumentStore());
    await rated(target, "old", 1);
    const reload = vi.fn();
    const fresh = await mount({ labelStore: target, reload });
    const freshDialog = await openSettings(fresh.root, "data");
    await chooseFile(fileInput(freshDialog, en.setup.backup.labelsImport), original.files[0]!.text);
    await vi.waitFor(() => expect(freshDialog.textContent).toContain(en.setup.backup.labelsImported(1)));
    await expect(target.dataset()).resolves.toEqual(exported);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("refuses an invalid or foreign-version file with an error and keeps the ratings and the criteria", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    await rated(labelStore);
    await labelStore.setCriteria("Kept.");
    const before = await labelStore.dataset();
    const reload = vi.fn();
    const { root } = await mount({ labelStore, reload });
    const dialog = await openSettings(root, "data");

    await chooseFile(fileInput(dialog, en.setup.backup.labelsImport), JSON.stringify({ schemaVersion: 99, criteria: "", labels: [] }));
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("update the app"));
    await chooseFile(fileInput(dialog, en.setup.backup.labelsImport), "{ not json");
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("not valid JSON"));
    await chooseFile(fileInput(dialog, en.setup.backup.labelsImport), JSON.stringify({ schemaVersion: 1, criteria: "", labels: [{ nonsense: true }] }));
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("dataset.labels[0]"));

    await expect(labelStore.dataset()).resolves.toEqual(before);
    expect(reload).not.toHaveBeenCalled();
  });

  it("says that the ratings may be partly replaced when saving fails part-way", async () => {
    const real = labelStoreOn(memoryDocumentStore());
    const labelStore: LabelStore = { ...real, replaceDataset: async () => Promise.reject(new Error("Quota exceeded")) };
    const reload = vi.fn();
    const { root } = await mount({ labelStore, reload });
    const dialog = await openSettings(root, "data");

    await chooseFile(fileInput(dialog, en.setup.backup.labelsImport), JSON.stringify({ schemaVersion: 1, labels: [] }));

    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("partly replaced"));
    expect(reload).not.toHaveBeenCalled();
  });

  it("edits the criteria in the app and saves them with the dataset", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const { root } = await mount({ labelStore });
    const dialog = await openSettings(root, "data");

    await vi.waitFor(() => expect(criteriaField(dialog)).not.toBeNull());
    await typeInto(criteriaField(dialog), "2 means worth a closer look.");
    await press(dialog, en.setup.backup.criteriaSave);

    await vi.waitFor(() => expect(dialog.textContent).toContain(en.setup.backup.criteriaSaved));
    await expect(labelStore.criteria()).resolves.toBe("2 means worth a closer look.");
    await expect(labelStore.dataset()).resolves.toMatchObject({ criteria: "2 means worth a closer look." });
  });

  it("shows the saved criteria and reports a failed save", async () => {
    const real = labelStoreOn(memoryDocumentStore());
    await real.setCriteria("Saved before.");
    const labelStore: LabelStore = { ...real, setCriteria: async () => Promise.reject(new Error("The disk is full")) };
    const { root } = await mount({ labelStore });
    const dialog = await openSettings(root, "data");

    await vi.waitFor(() => expect(criteriaField(dialog)?.value).toBe("Saved before."));
    await typeInto(criteriaField(dialog), "Changed.");
    await press(dialog, en.setup.backup.criteriaSave);

    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("The disk is full"));
  });

  it("has no dataset rows without a label store, and is worded in German too", async () => {
    const without = await mount();
    const dialog = await openSettings(without.root, "data");
    expect(dialog.textContent).not.toContain(en.setup.backup.labelsTitle);
    render(null, without.root);
    without.root.remove();

    const german = await mount({ labelStore: labelStoreOn(memoryDocumentStore()), messages: de });
    const germanDialog = await openSettings(german.root, "data", de);
    expect(germanDialog.textContent).toContain(de.setup.backup.labelsTitle);
    await vi.waitFor(() => expect(germanDialog.textContent).toContain(de.setup.backup.criteriaTitle));
  });

  it("is part of the backup of all data: a round trip restores the labels and the criteria", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    await rated(labelStore);
    await labelStore.setCriteria("Backed up with the rest.");
    const original = await mount({ labelStore });
    const dialog = await openSettings(original.root, "data");
    await press(dialog, en.setup.backup.export);
    await vi.waitFor(() => expect(original.files).toHaveLength(1));
    render(null, original.root);
    original.root.remove();

    const target = labelStoreOn(memoryDocumentStore());
    const reload = vi.fn();
    const fresh = await mount({ labelStore: target, reload });
    const freshDialog = await openSettings(fresh.root, "data");
    await chooseFile(fileInput(freshDialog, en.setup.backup.import), original.files[0]!.text);

    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    await expect(target.dataset()).resolves.toEqual(await labelStore.dataset());
  });
});
