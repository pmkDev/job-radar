// @vitest-environment happy-dom
import { render } from "preact";
import { parseProfile, PROFILE_SCHEMA_VERSION, type Profile, type ProfileStore } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { indexedDbProfileStore } from "../src/indexeddb-profile-store.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];
const editor = en.setup.dialog.profile.editor;

/** An invented profile: invented person, invented companies, example.com; one variant builds on a skill. */
const example = (): Profile =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "invented-profile",
    profileVersion: 2,
    master: {
      positions: [{ id: "pos-lead", title: "Team Lead", company: "Example Software GmbH", start: "2021-03", achievements: ["Built the release pipeline"] }],
      skills: [
        { id: "skill-ts", name: "TypeScript", years: 8 },
        { id: "skill-go", name: "Go" },
      ],
      languages: [{ id: "lang-de", name: "German", level: "native" }],
      education: [],
      certifications: [],
      contact: [
        { id: "contact-name", kind: "name", value: "Jordan Example" },
        { id: "contact-mail", kind: "email", value: "jordan@example.com" },
      ],
    },
    variants: [{ id: "platform", label: "Platform", targetRole: "Platform Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead", "skill-go"] }],
  });

let container: HTMLElement | undefined;

async function mount(store: ProfileStore, messages: Messages = en) {
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={messages}
      storage={memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) })}
      markStore={memoryMarkStore()}
      plugins={plugins}
      profileStore={store}
      newProfileId={() => "1234abcd-0000-4000-8000-000000000000"}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return openSettings(container, "profile", messages);
}

async function savedStore(profile: Profile = example()) {
  const store = indexedDbProfileStore(new IDBFactory());
  await store.save(profile);
  return store;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const button = (root: HTMLElement, label: string) => {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent?.trim() === label || candidate.getAttribute("aria-label") === label);
  if (!found) throw new Error(`No button ${label}`);
  return found;
};
const stage = (dialog: HTMLElement) => dialog.querySelector(".profile-import")?.getAttribute("data-stage");
/** Lets Preact render what the last event changed. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const type = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
};
const press = async (target: HTMLButtonElement) => {
  target.click();
  await settle();
};
const fieldOf = (dialog: HTMLElement, fact: string, key: string) => dialog.querySelector<HTMLInputElement>(`[data-fact="${fact}"] [data-field="${key}"]`)!;
const save = (dialog: HTMLElement) => dialog.querySelector<HTMLButtonElement>('.profile-editor [data-action="save"]')!;

async function openEditor(store: ProfileStore, messages: Messages = en) {
  const dialog = await mount(store, messages);
  await vi.waitFor(() => expect(stage(dialog)).toBe("edit"));
  return dialog;
}

describe("the profile editor", () => {
  it("opens on the saved profile, shown as a CV, and keeps the import beside it", async () => {
    const dialog = await openEditor(await savedStore());
    const page = dialog.querySelector(".cv-page")!;
    expect(page.textContent).toContain("Jordan Example");
    expect(page.textContent).toContain("jordan@example.com");
    expect(page.textContent).toContain("Team Lead · Example Software GmbH");
    expect(page.textContent).toContain("Built the release pipeline");
    expect([...dialog.querySelectorAll("[data-mode-button]")].map((mode) => mode.textContent)).toEqual([en.setup.dialog.profile.modes.edit, en.setup.dialog.profile.modes.cv, en.setup.dialog.profile.modes.facts]);
    expect(save(dialog).disabled).toBe(true);
  });

  it("opens the import when no profile is saved", async () => {
    const dialog = await mount(indexedDbProfileStore(new IDBFactory()));
    await vi.waitFor(() => expect(stage(dialog)).toBe("paste"));
    expect(dialog.querySelector('[data-mode-button="edit"]')).toBeNull();
  });

  it("saves a fact changed in place, raises the version and keeps the id and the role variants", async () => {
    const store = await savedStore();
    const dialog = await openEditor(store);
    await press(button(dialog, editor.edit("Team Lead · Example Software GmbH")));
    await type(fieldOf(dialog, "pos-lead", "title"), "Head of Platform");
    await press(button(dialog, editor.done));
    expect(dialog.querySelector(".cv-page")?.textContent).toContain("Head of Platform · Example Software GmbH");
    await press(save(dialog));
    await vi.waitFor(() => expect(dialog.querySelector('.profile-editor [role="status"]')?.textContent).toBe(editor.saved(4, 0)));
    const stored = await store.load();
    expect(stored?.profileId).toBe("invented-profile");
    expect(stored?.profileVersion).toBe(4);
    expect(stored?.master.positions[0]?.title).toBe("Head of Platform");
    expect(stored?.variants).toEqual(example().variants);
  });

  it("adds a fact with a new id and deletes one, dropping the reference of a variant to it", async () => {
    const store = await savedStore();
    const dialog = await openEditor(store);
    await press(button(dialog, `+ ${editor.add.skills}`));
    await type(fieldOf(dialog, "skill-1234abcd", "name"), "Rust");
    await press(button(dialog, editor.done));
    await press(button(dialog, editor.edit("Go")));
    await press(button(dialog, editor.remove));
    await press(save(dialog));
    await vi.waitFor(() => expect(dialog.querySelector('.profile-editor [role="status"]')?.textContent).toBe(editor.saved(4, 1)));
    const stored = await store.load();
    expect(stored?.master.skills.map((skill) => [skill.id, skill.name])).toEqual([
      ["skill-ts", "TypeScript"],
      ["skill-1234abcd", "Rust"],
    ]);
    expect(stored?.variants[0]?.factIds).toEqual(["pos-lead"]);
  });

  it("edits contact details beside the page", async () => {
    const store = await savedStore();
    const dialog = await openEditor(store);
    await type(fieldOf(dialog, "contact-mail", "value"), "jordan.example@example.com");
    await press(save(dialog));
    await vi.waitFor(async () => expect((await store.load())?.master.contact[1]?.value).toBe("jordan.example@example.com"));
  });

  it("names a fact the profile format does not accept and saves nothing", async () => {
    const store = await savedStore();
    const dialog = await openEditor(store);
    await press(button(dialog, editor.edit("Team Lead · Example Software GmbH")));
    await type(fieldOf(dialog, "pos-lead", "start"), "March 2021");
    await press(save(dialog));
    await vi.waitFor(() => expect(dialog.querySelector('.profile-editor [role="alert"]')?.textContent).toContain(en.setup.dialog.profile.problems.month));
    expect((await store.load())?.profileVersion).toBe(3);
  });

  it("does not overwrite a profile saved meanwhile and reloads it on request", async () => {
    const store = await savedStore();
    const dialog = await openEditor(store);
    await type(fieldOf(dialog, "contact-mail", "value"), "changed@example.com");
    const elsewhere = await store.save({ ...example(), profileVersion: 3, master: { ...example().master, certifications: [{ id: "cert-new", name: "Invented Certificate" }] } });
    await press(save(dialog));
    await vi.waitFor(() => expect(dialog.querySelector('.profile-editor [role="alert"]')?.textContent).toContain(editor.changedMeanwhile));
    expect((await store.load())?.profileVersion).toBe(elsewhere.profileVersion);
    await press(button(dialog, editor.reload));
    await vi.waitFor(() => expect(dialog.querySelector(".cv-page")?.textContent).toContain("Invented Certificate"));
    expect(fieldOf(dialog, "contact-mail", "value").value).toBe("jordan@example.com");
  });

  it("discards the changes on request", async () => {
    const dialog = await openEditor(await savedStore());
    await type(fieldOf(dialog, "contact-mail", "value"), "changed@example.com");
    await press(button(dialog, editor.discard));
    expect(fieldOf(dialog, "contact-mail", "value").value).toBe("jordan@example.com");
    expect(save(dialog).disabled).toBe(true);
  });

  it("keeps unsaved changes while the user looks at the import", async () => {
    const dialog = await openEditor(await savedStore());
    await type(fieldOf(dialog, "contact-mail", "value"), "changed@example.com");
    await press(dialog.querySelector<HTMLButtonElement>('[data-mode-button="cv"]')!);
    expect(stage(dialog)).toBe("paste");
    await press(dialog.querySelector<HTMLButtonElement>('[data-mode-button="edit"]')!);
    expect(fieldOf(dialog, "contact-mail", "value").value).toBe("changed@example.com");
    expect(save(dialog).disabled).toBe(false);
  });

  it("has its texts in German as well", async () => {
    const dialog = await openEditor(await savedStore(), de);
    expect(dialog.querySelector('[data-mode-button="edit"]')?.textContent).toBe("Profil bearbeiten");
    expect(dialog.querySelector(".profile-editor")?.textContent).toContain(de.setup.dialog.profile.editor.intro);
    expect(button(dialog, `+ ${de.setup.dialog.profile.editor.add.skills}`)).toBeDefined();
  });
});
