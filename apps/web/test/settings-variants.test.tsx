// @vitest-environment happy-dom
import { render } from "preact";
import { MAX_PROFILE_VARIANTS, parseProfile, PROFILE_SCHEMA_VERSION, type Profile, type ProfileStore, type ProfileVariant } from "@job-radar/core";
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

/** An invented profile with two facts and the given variants. */
const profileWith = (variants: ProfileVariant[] = []): Profile =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "variant-ui-tests",
    profileVersion: 1,
    master: {
      positions: [{ id: "pos-lead", title: "Lead", company: "Beispiel Software GmbH", start: "2021-03", achievements: ["Built a small platform team"] }],
      skills: [{ id: "skill-typescript", name: "TypeScript", years: 8 }],
      languages: [],
      education: [],
      certifications: [],
      contact: [],
    },
    variants,
  });

const variant = (id: string, label = id): ProfileVariant => ({ id, label, targetRole: `Role ${id}`, rolePresets: [], skillWeights: [], conditions: {}, factIds: [] });

let container: HTMLElement | undefined;

async function mount(store: ProfileStore, messages: Messages = en) {
  if (container) render(null, container);
  container?.remove();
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
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  const dialog = await openSettings(container, "variants", messages);
  await vi.waitFor(() => expect(dialog.querySelector("[data-variants], [data-variants=no-profile]")).not.toBeNull());
  return dialog;
}

async function seeded(variants: ProfileVariant[] = []) {
  const store = indexedDbProfileStore(new IDBFactory());
  const saved = await store.save(profileWith(variants));
  return { store, saved };
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const button = (root: HTMLElement, label: string) => {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === label || candidate.getAttribute("aria-label") === label);
  if (!found) throw new Error(`No button ${label}`);
  return found;
};
const form = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>("[data-variant-form]")!;
const field = (dialog: HTMLElement, name: string) => form(dialog).querySelector<HTMLInputElement | HTMLSelectElement>(`[data-field="${name}"]`)!;
const check = (dialog: HTMLElement, group: string, value: string) => form(dialog).querySelector<HTMLInputElement>(`[data-group="${group}"] [data-value="${value}"]`)!;

/** Lets the page render what an event changed, as a person's next action would only come after it. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function type(element: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> {
  element.value = value;
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  await settle();
}
const tick = async (box: HTMLInputElement) => {
  box.click();
  await settle();
};
const stored = async (store: ProfileStore) => (await store.load())!;

describe.each([
  ["English", en],
  ["German", de],
] as const)("the role variants page in %s", (_language, messages) => {
  const text = messages.setup.dialog.variants;

  it("creates, edits and deletes a variant; each change is stored, raises the version and leaves the facts alone", async () => {
    const { store, saved } = await seeded();
    const dialog = await mount(store, messages);
    expect(dialog.querySelector("[data-variant-count]")?.textContent).toBe(text.count(0, MAX_PROFILE_VARIANTS));

    // Create.
    button(dialog, text.add).click();
    await vi.waitFor(() => expect(form(dialog)).not.toBeNull());
    await type(field(dialog, "label"), "Applied AI");
    await type(field(dialog, "targetRole"), "AI Engineer");
    await tick(check(dialog, "rolePresets", "backend"));
    await tick(check(dialog, "regions", "europe"));
    await tick(check(dialog, "workModels", "remote"));
    await tick(check(dialog, "seniority", "senior"));
    await tick(check(dialog, "facts", "skill-typescript"));
    button(dialog, text.addSkill).click();
    await vi.waitFor(() => expect(form(dialog).querySelector("[data-skill-row]")).not.toBeNull());
    await type(form(dialog).querySelector<HTMLInputElement>('[data-skill-row] [data-field="skill"]')!, "Python");
    await type(form(dialog).querySelector<HTMLSelectElement>('[data-skill-row] [data-field="weight"]')!, "5");
    await type(field(dialog, "salaryAmount"), "70000");
    await type(field(dialog, "languagesOfWork"), "en, de");
    button(dialog, text.save).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-status]")).not.toBeNull());

    const created = await stored(store);
    expect(created.profileVersion).toBeGreaterThan(saved.profileVersion);
    expect(created.master).toEqual(saved.master);
    expect(created.variants).toEqual([
      {
        id: "applied-ai",
        label: "Applied AI",
        targetRole: "AI Engineer",
        rolePresets: ["backend"],
        skillWeights: [{ skill: "Python", weight: 5 }],
        conditions: { regions: ["europe"], workModels: ["remote"], minimumSalary: { amount: 70000, currency: "EUR", period: "year" }, languagesOfWork: ["en", "de"] },
        seniority: ["senior"],
        factIds: ["skill-typescript"],
      },
    ]);
    expect(dialog.querySelector("[data-variant=applied-ai]")?.textContent).toContain("AI Engineer");
    expect(dialog.querySelector("[data-variant-count]")?.textContent).toBe(text.count(1, MAX_PROFILE_VARIANTS));

    // Edit: change the target role and clear the seniority wish.
    button(dialog, text.edit("Applied AI")).click();
    await vi.waitFor(() => expect(field(dialog, "targetRole").value).toBe("AI Engineer"));
    expect(check(dialog, "seniority", "senior").checked).toBe(true);
    await type(field(dialog, "targetRole"), "Staff AI Engineer");
    await tick(check(dialog, "seniority", "senior"));
    button(dialog, text.save).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-variant=applied-ai]")?.textContent).toContain("Staff AI Engineer"));
    const edited = await stored(store);
    expect(edited.profileVersion).toBeGreaterThan(created.profileVersion);
    expect(edited.master).toEqual(saved.master);
    expect(edited.variants[0]?.targetRole).toBe("Staff AI Engineer");
    expect(edited.variants[0]).not.toHaveProperty("seniority");
    expect(edited.variants[0]?.id).toBe("applied-ai");

    // Delete: asks first, and keeping it changes nothing.
    button(dialog, text.remove("Applied AI")).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-confirm=remove]")).not.toBeNull());
    button(dialog, text.removeKeep).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-confirm=remove]")).toBeNull());
    expect((await stored(store)).profileVersion).toBe(edited.profileVersion);
    button(dialog, text.remove("Applied AI")).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-confirm=remove]")).not.toBeNull());
    button(dialog, text.removeYes).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-variant=applied-ai]")).toBeNull());
    const removed = await stored(store);
    expect(removed.variants).toEqual([]);
    expect(removed.profileVersion).toBeGreaterThan(edited.profileVersion);
    expect(removed.master).toEqual(saved.master);
  });

  it("sets the optional seniority wish, changes it and shows it in the list", async () => {
    const { store } = await seeded([variant("management", "Management")]);
    const dialog = await mount(store, messages);
    expect(dialog.querySelector("[data-seniority]")).toBeNull();

    button(dialog, text.edit("Management")).click();
    await vi.waitFor(() => expect(form(dialog)).not.toBeNull());
    await tick(check(dialog, "seniority", "lead"));
    await tick(check(dialog, "seniority", "principal"));
    button(dialog, text.save).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-seniority]")).not.toBeNull());
    expect((await stored(store)).variants[0]?.seniority).toEqual(["lead", "principal"]);

    button(dialog, text.edit("Management")).click();
    await vi.waitFor(() => expect(check(dialog, "seniority", "lead").checked).toBe(true));
    await tick(check(dialog, "seniority", "lead"));
    button(dialog, text.save).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-seniority]")?.textContent).not.toContain(messages.setup.dialog.profile.seniorityLevels.lead));
    expect((await stored(store)).variants[0]?.seniority).toEqual(["principal"]);
  });

  it("shows a field error for a skill row without a name and stores nothing", async () => {
    const { store, saved } = await seeded();
    const dialog = await mount(store, messages);
    button(dialog, text.add).click();
    await vi.waitFor(() => expect(form(dialog)).not.toBeNull());
    await type(field(dialog, "label"), "Applied AI");
    await type(field(dialog, "targetRole"), "AI Engineer");
    button(dialog, text.addSkill).click();
    await vi.waitFor(() => expect(form(dialog).querySelector("[data-skill-row]")).not.toBeNull());
    button(dialog, text.save).click();
    await vi.waitFor(() => expect(form(dialog).querySelector("[data-problem=skill-name]")).not.toBeNull());
    expect(form(dialog).textContent).toContain(text.problems.skillWeights["skill-name"]);
    expect((await stored(store)).profileVersion).toBe(saved.profileVersion);
  });

  it("keeps the form in progress when the user switches to another settings section and back", async () => {
    const { store } = await seeded();
    const dialog = await mount(store, messages);
    button(dialog, text.add).click();
    await vi.waitFor(() => expect(form(dialog)).not.toBeNull());
    await type(field(dialog, "label"), "Draft variant");

    const item = (name: string) => [...dialog.querySelectorAll<HTMLButtonElement>("nav button")].find((candidate) => candidate.textContent === name)!;
    item(messages.setup.dialog.sections.appearance).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-section=appearance]")).not.toBeNull());
    item(messages.setup.dialog.sections.variants).click();
    await vi.waitFor(() => expect(dialog.querySelector<HTMLElement>("[data-section=variants]")?.hidden).toBe(false));
    expect(field(dialog, "label").value).toBe("Draft variant");
  });

  it("refuses an invalid condition, says why and stores nothing", async () => {
    const { store, saved } = await seeded();
    const dialog = await mount(store, messages);
    button(dialog, text.add).click();
    await vi.waitFor(() => expect(form(dialog)).not.toBeNull());

    button(dialog, text.save).click();
    await vi.waitFor(() => expect(form(dialog).querySelector("[data-problem=empty]")).not.toBeNull());
    expect(form(dialog).textContent).toContain(text.problems.label.empty);
    expect(form(dialog).textContent).toContain(text.problems.targetRole.empty);

    await type(field(dialog, "label"), "Applied AI");
    await type(field(dialog, "targetRole"), "AI Engineer");
    await type(field(dialog, "salaryAmount"), "-1000");
    button(dialog, text.save).click();
    await vi.waitFor(() => expect(form(dialog).textContent).toContain(text.problems.salaryAmount["salary-negative"]));
    await type(field(dialog, "languagesOfWork"), "english");
    button(dialog, text.save).click();
    await vi.waitFor(() => expect(form(dialog).textContent).toContain(text.problems.languagesOfWork["language-code"]("english")));

    expect(await stored(store)).toEqual(saved);
  });

  it("limits the number of variants and says so", async () => {
    const { store, saved } = await seeded([variant("first"), variant("second")]);
    const dialog = await mount(store, messages);
    expect(dialog.querySelector("[data-variant-count]")?.textContent).toBe(text.count(2, MAX_PROFILE_VARIANTS));
    expect(button(dialog, text.add).disabled).toBe(false);
    expect(dialog.querySelector("[data-limit-reached]")).toBeNull();

    // A third variant fills the profile; the fourth cannot be started.
    button(dialog, text.add).click();
    await vi.waitFor(() => expect(form(dialog)).not.toBeNull());
    await type(field(dialog, "label"), "Third");
    await type(field(dialog, "targetRole"), "Third role");
    button(dialog, text.save).click();
    await vi.waitFor(() => expect(dialog.querySelector("[data-variant=third]")).not.toBeNull());
    expect(button(dialog, text.add).disabled).toBe(true);
    expect(dialog.querySelector("[data-limit-reached]")?.textContent).toBe(text.limitReached(MAX_PROFILE_VARIANTS));
    expect(dialog.querySelector("[data-variant-count]")?.textContent).toBe(text.count(3, MAX_PROFILE_VARIANTS));
    expect((await stored(store)).variants).toHaveLength(MAX_PROFILE_VARIANTS);
    expect((await stored(store)).master).toEqual(saved.master);
  });

  it("offers no field that changes a fact", async () => {
    const { store } = await seeded([variant("management", "Management")]);
    const dialog = await mount(store, messages);
    button(dialog, text.edit("Management")).click();
    await vi.waitFor(() => expect(form(dialog)).not.toBeNull());
    // The facts appear as references to tick, with their names; no text field holds a fact's value.
    expect(form(dialog).querySelector('[data-group="facts"]')?.textContent).toContain("TypeScript");
    expect(form(dialog).querySelector('[data-group="facts"] input:not([type="checkbox"])')).toBeNull();
    expect(form(dialog).querySelector("textarea")).toBeNull();
  });
});

describe("a variant deleted in another tab", () => {
  it("is not added back by saving an edit of it", async () => {
    const { store } = await seeded([variant("management", "Management"), variant("tech", "Tech")]);
    const dialog = await mount(store);
    button(dialog, en.setup.dialog.variants.edit("Management")).click();
    await vi.waitFor(() => expect(form(dialog)).not.toBeNull());
    await type(field(dialog, "targetRole"), "Changed");
    const current = await stored(store);
    const afterOtherTab = await store.save({ ...current, variants: current.variants.filter(({ id }) => id !== "management") });

    button(dialog, en.setup.dialog.variants.save).click();
    await vi.waitFor(() => expect(form(dialog).querySelector('[role="alert"]')?.textContent).toContain(en.setup.dialog.variants.gone));
    expect(await stored(store)).toEqual(afterOtherTab);
  });
});

describe("the role variants page without a usable profile", () => {
  it("asks for a profile first when none is saved", async () => {
    const dialog = await mount(indexedDbProfileStore(new IDBFactory()));
    expect(dialog.querySelector("[data-variants=no-profile]")?.textContent).toBe(en.setup.dialog.variants.noProfile);
    expect(dialog.querySelector("[data-action=add-variant]")).toBeNull();
  });

  it("refuses to save a variant that refers to a fact another tab removed, says why and stores nothing", async () => {
    const { store } = await seeded([{ ...variant("management", "Management"), factIds: ["skill-typescript"] }]);
    const dialog = await mount(store);
    button(dialog, en.setup.dialog.variants.edit("Management")).click();
    await vi.waitFor(() => expect(form(dialog)).not.toBeNull());
    // Another tab replaces the facts; the variant still refers to the removed one.
    const current = await stored(store);
    await store.save({ ...current, master: { ...current.master, skills: [] }, variants: current.variants.map((other) => ({ ...other, factIds: [] })) });
    const afterOtherTab = await stored(store);

    button(dialog, en.setup.dialog.variants.save).click();
    await vi.waitFor(() => expect(form(dialog).querySelector('[role="alert"]')?.textContent).toContain("skill-typescript"));
    expect(await stored(store)).toEqual(afterOtherTab);
  });
});
