// @vitest-environment happy-dom
import { render } from "preact";
import { fakeAiProvider, JobRadarError, parseProfile, PROFILE_SCHEMA_VERSION, suggestedAiModel, type AiCapabilities, type Profile, type ProfileStore } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiProviderFactory } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { indexedDbProfileStore } from "../src/indexeddb-profile-store.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const PLACEHOLDER = "placeholder-ai-key";
const plugins = [fakeBoard("fakeboard", "Fake Board")];
const TEXT_ONLY: AiCapabilities = { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false };

/** An invented CV in German: invented person, invented companies, example.com. */
const CV_TEXT = `Jordan Beispiel
jordan.beispiel@example.com | Beispielstadt

Berufserfahrung
Teamleiter Plattform, Beispiel Software GmbH, seit März 2021
Softwareentwickler, Muster Systeme AG, 2015 bis Februar 2021

Kenntnisse: TypeScript (8 Jahre), Node.js
Sprachen: Deutsch (Muttersprache), Englisch (fließend)`;

/** What the model answers for it, in the shape of the extraction schema. */
const ANSWER = {
  positions: [
    { title: "Teamleiter Plattform", company: "Beispiel Software GmbH", start: "2021-03", end: null, summary: null, achievements: [], uncertain: false },
    { title: "Softwareentwickler", company: "Muster Systeme AG", start: "2015-01", end: "2021-02", summary: null, achievements: [], uncertain: true },
  ],
  skills: [
    { name: "TypeScript", years: 8, lastUsedYear: null, uncertain: false },
    { name: "Node.js", years: null, lastUsedYear: null, uncertain: true },
  ],
  languages: [
    { name: "Deutsch", level: "native", uncertain: false },
    { name: "Englisch", level: "C1", uncertain: true },
  ],
  education: [],
  certifications: [],
  contact: [{ kind: "email", value: "jordan.beispiel@example.com", uncertain: false }],
  seniority: { level: "lead", uncertain: true },
  yearsOfExperience: { value: 11, uncertain: false },
};

const LEAD_ID = "pos-teamleiter-plattform-beispiel-software-gmbh";
const UNSURE_ID = "pos-softwareentwickler-muster-systeme-ag";

/** An invented profile that was saved earlier: a fact the new CV has too, one it does not have, and a variant on both. */
const example = (): Profile =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "earlier-profile",
    profileVersion: 4,
    master: {
      positions: [{ id: LEAD_ID, title: "Lead", company: "Beispiel Software GmbH", start: "2020-01", achievements: [] }],
      skills: [{ id: "skill-rust", name: "Rust" }],
      languages: [],
      education: [],
      certifications: [],
      contact: [],
    },
    variants: [{ id: "management", label: "Management", targetRole: "Head of Platform", rolePresets: [], skillWeights: [], conditions: {}, factIds: [LEAD_ID, "skill-rust"] }],
  });

let container: HTMLElement | undefined;

type AiProviderName = "anthropic" | "gemini" | "ollama";

/** Browser storage with the setup done, the keys of `providers` remembered and CV extraction set to `task`. */
function storage(providers: readonly AiProviderName[] = ["anthropic"], task?: object) {
  const keys = Object.fromEntries(providers.map((provider) => [AI_KEY_VARS[provider], PLACEHOLDER]));
  return memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify(keys),
    ...(task ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ "cv-extraction": task }) } : {}),
  });
}

/** A fake provider that answers the extraction with `answer`, and the factory that hands it out. */
function scripted(answer: unknown = ANSWER, capabilities: AiCapabilities = TEXT_ONLY) {
  const fake = fakeAiProvider({ capabilities, structured: [typeof answer === "string" ? answer : JSON.stringify(answer)] });
  const factory = vi.fn<AiProviderFactory>(() => fake.provider);
  return { fake, factory };
}

interface MountOptions {
  store?: ProfileStore;
  factory?: AiProviderFactory;
  browserStorage?: ReturnType<typeof storage>;
  messages?: Messages;
}

async function mount({ store = indexedDbProfileStore(new IDBFactory()), factory, browserStorage = storage(), messages = en }: MountOptions = {}) {
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={messages}
      storage={browserStorage}
      markStore={memoryMarkStore()}
      plugins={plugins}
      profileStore={store}
      newProfileId={() => "profile-for-tests"}
      {...(factory ? { createAiProvider: factory } : {})}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return { store, dialog: await openSettings(container, "profile", messages), messages };
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const button = (dialog: HTMLElement, label: string) => {
  const found = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === label || candidate.getAttribute("aria-label") === label);
  if (!found) throw new Error(`No button ${label}`);
  return found;
};
const stage = (dialog: HTMLElement) => dialog.querySelector(".profile-import")?.getAttribute("data-stage");
const waitForStage = (dialog: HTMLElement, name: string) => vi.waitFor(() => expect(stage(dialog)).toBe(name));
const fact = (dialog: HTMLElement, id: string) => dialog.querySelector<HTMLElement>(`[data-fact="${id}"]`)!;
const input = (dialog: HTMLElement, id: string, field: string) => fact(dialog, id).querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[data-field="${field}"]`)!;

function type(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

/** Types the CV into the text field and presses "Extract profile"; returns once the notice is shown. */
async function pasteAndAsk(dialog: HTMLElement, messages: Messages = en, cv = CV_TEXT): Promise<void> {
  type(dialog.querySelector<HTMLTextAreaElement>(".profile-cv textarea")!, cv);
  await vi.waitFor(() => expect(button(dialog, messages.setup.dialog.profile.extract).disabled).toBe(false));
  button(dialog, messages.setup.dialog.profile.extract).click();
  await waitForStage(dialog, "confirm");
}

/** Pastes the CV and confirms the notice; returns once the review is shown. */
async function pasteAndSend(dialog: HTMLElement, messages: Messages = en, cv = CV_TEXT): Promise<void> {
  await pasteAndAsk(dialog, messages, cv);
  button(dialog, messages.setup.dialog.profile.confirmSend(messages.setup.dialog.aiTasks.providers.anthropic)).click();
  await waitForStage(dialog, "review");
}

describe("the profile page: import a pasted CV", () => {
  it("goes from paste to a stored profile: notice, review, a correction and a raised version", async () => {
    const { fake, factory } = scripted();
    const { store, dialog } = await mount({ factory });

    await pasteAndAsk(dialog);

    // The notice names the provider and the model; until it is confirmed nothing is sent and nothing is saved.
    const notice = dialog.querySelector("[data-notice=send]")?.textContent ?? "";
    expect(notice).toContain("Anthropic");
    expect(notice).toContain(suggestedAiModel("cv-extraction", "anthropic")!);
    expect(fake.requests).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();
    await expect(store.load()).resolves.toBeUndefined();

    button(dialog, en.setup.dialog.profile.confirmSend("Anthropic")).click();
    await waitForStage(dialog, "review");
    expect(fake.requests).toHaveLength(1);
    expect(factory).toHaveBeenCalledWith("anthropic", PLACEHOLDER);
    // The review is not yet the save.
    await expect(store.load()).resolves.toBeUndefined();

    // The draft is shown field by field; the user corrects one.
    expect(input(dialog, LEAD_ID, "title").value).toBe("Teamleiter Plattform");
    expect(input(dialog, "skill-typescript", "years").value).toBe("8");
    type(input(dialog, "skill-typescript", "years"), "9");
    type(input(dialog, LEAD_ID, "company"), "Beispiel Software AG");
    await vi.waitFor(() => expect(input(dialog, LEAD_ID, "company").value).toBe("Beispiel Software AG"));
    await expect(store.load()).resolves.toBeUndefined();

    button(dialog, en.setup.dialog.profile.save).click();
    await waitForStage(dialog, "saved");

    const saved = await store.load();
    expect(saved?.profileId).toBe("profile-for-tests");
    expect(saved?.profileVersion).toBeGreaterThan(1);
    expect(saved?.master.skills.find(({ id }) => id === "skill-typescript")?.years).toBe(9);
    expect(saved?.master.positions.find(({ id }) => id === LEAD_ID)?.company).toBe("Beispiel Software AG");
    // Saving is the confirmation: no fact stays marked as unsure.
    expect(JSON.stringify(saved)).not.toContain("uncertain");
    expect(dialog.textContent).toContain(en.setup.dialog.profile.saved(saved!.profileVersion));
    // The pasted text is not kept after the save.
    button(dialog, en.setup.dialog.profile.importAnother).click();
    await waitForStage(dialog, "paste");
    expect(dialog.querySelector<HTMLTextAreaElement>(".profile-cv textarea")?.value).toBe("");
  });

  it("marks the uncertain facts and lists them before the others", async () => {
    const { dialog } = await mount({ factory: scripted().factory });
    await pasteAndSend(dialog);

    const groups = [...dialog.querySelectorAll<HTMLElement>(".profile-group")];
    expect(groups[0]?.getAttribute("data-group")).toBe("uncertain");
    const first = [...groups[0]!.querySelectorAll<HTMLElement>("[data-fact]")].map((element) => element.getAttribute("data-fact"));
    expect(first).toEqual([UNSURE_ID, "skill-node-js", "lang-englisch"]);
    expect(groups[0]?.textContent).toContain(en.setup.dialog.profile.uncertainHeading(3));
    for (const element of groups[0]!.querySelectorAll<HTMLElement>("[data-fact]")) {
      expect(element.getAttribute("data-uncertain")).toBe("true");
      expect(element.querySelector(".profile-uncertain")?.textContent).toBe(en.setup.dialog.profile.uncertainMark);
    }
    // A sure fact is not marked and not in the first group.
    expect(fact(dialog, LEAD_ID).getAttribute("data-uncertain")).toBe("false");
    expect(groups[0]?.querySelector(`[data-fact="${LEAD_ID}"]`)).toBeNull();
    // The estimates of the whole CV are shown with their doubt.
    expect(dialog.querySelector('[data-group="estimates"]')?.textContent).toContain("Seniority: lead (unsure)");
  });

  it("shows an error and keeps the pasted text when the provider fails", async () => {
    const fake = fakeAiProvider({ capabilities: TEXT_ONLY, structured: [] });
    const { store, dialog } = await mount({ factory: () => fake.provider });

    await pasteAndAsk(dialog);
    button(dialog, en.setup.dialog.profile.confirmSend("Anthropic")).click();

    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')).not.toBeNull());
    expect(stage(dialog)).toBe("paste");
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("The extraction failed");
    expect(dialog.querySelector<HTMLTextAreaElement>(".profile-cv textarea")?.value).toBe(CV_TEXT);
    await expect(store.load()).resolves.toBeUndefined();
  });

  it("keeps the review and saves nothing when a correction is not a valid profile", async () => {
    const { store, dialog } = await mount({ factory: scripted().factory });
    await pasteAndSend(dialog);

    type(input(dialog, LEAD_ID, "start"), "March 2021");
    await vi.waitFor(() => expect(input(dialog, LEAD_ID, "start").value).toBe("March 2021"));
    button(dialog, en.setup.dialog.profile.save).click();

    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("cannot be saved yet"));
    expect(stage(dialog)).toBe("review");
    expect(input(dialog, LEAD_ID, "start").value).toBe("March 2021");
    await expect(store.load()).resolves.toBeUndefined();

    type(input(dialog, LEAD_ID, "start"), "2021-03");
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')).toBeNull());
    button(dialog, en.setup.dialog.profile.save).click();
    await waitForStage(dialog, "saved");
    await expect(store.load()).resolves.toMatchObject({ profileId: "profile-for-tests" });
  });

  it("removes a fact the user does not want", async () => {
    const { store, dialog } = await mount({ factory: scripted().factory });
    await pasteAndSend(dialog);

    button(dialog, en.setup.dialog.profile.remove("Node.js")).click();
    await vi.waitFor(() => expect(fact(dialog, "skill-node-js")).toBeNull());
    button(dialog, en.setup.dialog.profile.save).click();
    await waitForStage(dialog, "saved");

    expect((await store.load())?.master.skills.map(({ id }) => id)).toEqual(["skill-typescript"]);
  });

  it.each(["anthropic", "gemini", "ollama"] as const)("works with %s, which only needs text input", async (provider) => {
    const model = suggestedAiModel("cv-extraction", provider)!;
    const { fake, factory } = scripted(); // no PDF capability
    const { store, dialog } = await mount({
      factory,
      browserStorage: storage([provider], { provider, model, enabled: true, costLimitUsd: 0.5 }),
    });

    await pasteAndAsk(dialog);
    const name = en.setup.dialog.aiTasks.providers[provider];
    expect(dialog.querySelector("[data-notice=send]")?.textContent).toContain(name);
    button(dialog, en.setup.dialog.profile.confirmSend(name)).click();
    await waitForStage(dialog, "review");
    button(dialog, en.setup.dialog.profile.save).click();
    await waitForStage(dialog, "saved");

    expect(factory.mock.calls[0]?.[0]).toBe(provider);
    expect(fake.requests[0]).toMatchObject({ model });
    expect((await store.load())?.master.positions).toHaveLength(2);
  });

  it("does not offer the import while CV extraction is off or its provider is not set up", async () => {
    const off = await mount({ browserStorage: storage(["anthropic"], { provider: "anthropic", model: suggestedAiModel("cv-extraction", "anthropic")!, enabled: false, costLimitUsd: 0.5 }) });
    type(off.dialog.querySelector<HTMLTextAreaElement>(".profile-cv textarea")!, CV_TEXT);
    await vi.waitFor(() => expect(off.dialog.textContent).toContain(en.setup.dialog.profile.cannotRun.off));
    expect(button(off.dialog, en.setup.dialog.profile.extract).disabled).toBe(true);

    const noKey = await mount({ browserStorage: storage([]) });
    type(noKey.dialog.querySelector<HTMLTextAreaElement>(".profile-cv textarea")!, CV_TEXT);
    await vi.waitFor(() => expect(noKey.dialog.textContent).toContain(en.setup.dialog.profile.cannotRun.notSetUp("Anthropic")));
    expect(button(noKey.dialog, en.setup.dialog.profile.extract).disabled).toBe(true);
  });

  it("asks before it replaces a saved profile, keeps its id and variants and drops references to facts that are gone", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    const before = await store.save(example());
    expect(before.variants.length).toBeGreaterThan(0);
    expect(before.variants.some(({ factIds }) => factIds.length > 0)).toBe(true);
    const { dialog } = await mount({ store, factory: scripted().factory });

    await vi.waitFor(() => expect(dialog.textContent).toContain(en.setup.dialog.profile.savedProfile(before.profileVersion, before.master.positions.length, before.master.skills.length)));
    await pasteAndSend(dialog);

    // The facts of the saved profile are replaced only after an explicit yes.
    const save = button(dialog, en.setup.dialog.profile.save);
    expect(save.disabled).toBe(true);
    const confirm = dialog.querySelector<HTMLInputElement>('.notice input[type="checkbox"]')!;
    confirm.checked = true;
    confirm.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(save.disabled).toBe(false));
    save.click();
    await waitForStage(dialog, "saved");

    const after = (await store.load())!;
    expect(after.profileId).toBe(before.profileId);
    expect(after.profileVersion).toBeGreaterThan(before.profileVersion);
    expect(after.master.positions.map(({ id }) => id)).toEqual([LEAD_ID, UNSURE_ID]);
    expect(after.variants.map(({ id, label }) => ({ id, label }))).toEqual(before.variants.map(({ id, label }) => ({ id, label })));
    const known = new Set(Object.values(after.master).flatMap((facts) => facts.map(({ id }: { id: string }) => id)));
    expect(after.variants.every(({ factIds }) => factIds.every((id) => known.has(id)))).toBe(true);
    expect(dialog.textContent).toContain("Dropped");
  });

  it("does not replace a profile that was saved while the review was open without a new yes", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    const { dialog } = await mount({ store, factory: scripted().factory });
    await pasteAndSend(dialog);
    const other = await store.save(example());

    button(dialog, en.setup.dialog.profile.save).click();
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(en.setup.dialog.profile.changedMeanwhile));
    expect(stage(dialog)).toBe("review");
    await expect(store.load()).resolves.toEqual(other);
  });

  it("needs a new yes when the saved profile changed after the user agreed to replace it", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    const before = await store.save(example());
    const { dialog } = await mount({ store, factory: scripted().factory });
    await vi.waitFor(() => expect(dialog.textContent).toContain(en.setup.dialog.profile.savedProfile(before.profileVersion, 1, 1)));
    await pasteAndSend(dialog);
    const confirm = dialog.querySelector<HTMLInputElement>('.notice input[type="checkbox"]')!;
    confirm.checked = true;
    confirm.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(button(dialog, en.setup.dialog.profile.save).disabled).toBe(false));
    // Another tab saves a newer version, with a new fact, in the meantime.
    const newer = await store.save({ ...before, master: { ...before.master, skills: [...before.master.skills, { id: "skill-go", name: "Go" }] } });

    button(dialog, en.setup.dialog.profile.save).click();
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(en.setup.dialog.profile.changedMeanwhile));
    await expect(store.load()).resolves.toEqual(newer);
    expect(button(dialog, en.setup.dialog.profile.save).disabled).toBe(true);
  });

  it("keeps the review while the user looks at another section of the settings", async () => {
    const { dialog } = await mount({ factory: scripted().factory });
    await pasteAndSend(dialog);
    type(input(dialog, LEAD_ID, "company"), "Beispiel Software AG");
    await vi.waitFor(() => expect(input(dialog, LEAD_ID, "company").value).toBe("Beispiel Software AG"));

    [...dialog.querySelectorAll<HTMLButtonElement>("nav button")].find((item) => item.textContent === en.setup.dialog.sections.ai)!.click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-section="ai"]')).not.toBeNull());
    expect(dialog.querySelector<HTMLElement>('[data-section="profile"]')?.hidden).toBe(true);
    [...dialog.querySelectorAll<HTMLButtonElement>("nav button")].find((item) => item.textContent === en.setup.dialog.sections.profile)!.click();

    await vi.waitFor(() => expect(dialog.querySelector<HTMLElement>('[data-section="profile"]')?.hidden).toBe(false));
    expect(stage(dialog)).toBe("review");
    expect(input(dialog, LEAD_ID, "company").value).toBe("Beispiel Software AG");
  });

  it("does not offer the import when the app cannot build the provider's adapter", async () => {
    const { dialog } = await mount({});
    type(dialog.querySelector<HTMLTextAreaElement>(".profile-cv textarea")!, CV_TEXT);
    await vi.waitFor(() => expect(dialog.textContent).toContain(en.setup.dialog.profile.cannotRun.notSetUp("Anthropic")));
    expect(button(dialog, en.setup.dialog.profile.extract).disabled).toBe(true);
  });

  it("does not start while the saved profile cannot be read, and leaves it as it is", async () => {
    const damaged = new JobRadarError("INVALID_PROFILE", "The stored profile cannot be read and was left untouched.");
    const save = vi.fn();
    const store: ProfileStore = { load: async () => Promise.reject(damaged), save, replace: save };
    const { dialog } = await mount({ store, factory: scripted().factory });

    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("cannot be read"));
    type(dialog.querySelector<HTMLTextAreaElement>(".profile-cv textarea")!, CV_TEXT);
    expect(button(dialog, en.setup.dialog.profile.extract).disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("has every text in German as well", async () => {
    const { fake } = scripted();
    const { dialog } = await mount({ factory: () => fake.provider, messages: de });
    const text = de.setup.dialog.profile;

    await pasteAndAsk(dialog, de);
    expect(dialog.querySelector("[data-notice=send]")?.textContent).toBe(text.notice("Anthropic", suggestedAiModel("cv-extraction", "anthropic")!));
    button(dialog, text.confirmSend("Anthropic")).click();
    await waitForStage(dialog, "review");
    expect(dialog.textContent).toContain(text.uncertainHeading(3));
    expect(dialog.textContent).toContain(text.uncertainMark);
    expect(dialog.textContent).toContain(text.fields.positions.start);
    button(dialog, text.save).click();
    await waitForStage(dialog, "saved");
    expect(dialog.textContent).toContain(text.saved(2));
  });
});
