// @vitest-environment happy-dom
import { applicationFor, applicationStoreOn, cvVersionStoreOn, fakeAiProvider, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type AiProvider, type ApplicationStore, type CvVersionStore, type ProfileStore } from "@job-radar/core";
import { render } from "preact";
import { extractText, getDocumentProxy } from "unpdf";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiProviderFactory } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

const lead = jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH", locations: ["Berlin"], url: "https://fakeboard.invalid/b1" });
const view: RadarView = { rows: [lead], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }] };
const POSTING_TEXT = "You lead a team of engineers and work with TypeScript.";

const profile = () =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "tailor-tests",
    profileVersion: 1,
    master: {
      positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
      skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }],
      languages: [],
      education: [],
      certifications: [],
      contact: [{ id: "contact-mail", kind: "email", value: "someone@example.invalid" }],
    },
    variants: [{ id: "lead", label: "Engineering lead", targetRole: "Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead", "skill-ts"] }],
  });

const cvAnswer = (changes: object = {}) =>
  JSON.stringify({
    sections: [
      { kind: "summary", lines: [{ text: "Team Lead with six years of TypeScript.", factIds: ["pos-lead", "skill-ts"] }] },
      { kind: "experience", lines: [{ text: "Led a team of engineers at Marblefield Example AG.", factIds: ["pos-lead"] }, { text: "Ran Kubernetes clusters.", factIds: ["pos-lead"] }] },
    ],
    ...changes,
  });

const PLACEHOLDER = "placeholder-ai-key";
let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

interface Options {
  answers?: readonly string[];
  task?: object;
  noProfile?: boolean;
  messages?: Messages;
  /** Scripted embedding results; with them the embedding task is on (Ollama, so that its key is set up too). */
  embeddings?: readonly { vectors: number[][] }[];
  cvVersionStore?: CvVersionStore;
  applicationStore?: ApplicationStore;
  profileStore?: ProfileStore;
  /** Mounted without a place for CV versions: a CV is shown but never stored. */
  withoutVersionStore?: boolean;
}

async function mount(options: Options = {}) {
  const { answers = [cvAnswer()], task, noProfile = false, messages = en } = options;
  const cvVersionStore = options.cvVersionStore ?? cvVersionStoreOn(memoryDocumentStore());
  const fake = fakeAiProvider({ structured: answers, ...(options.embeddings ? { embeddings: options.embeddings } : {}) });
  const factory = vi.fn<AiProviderFactory>((): AiProvider => fake.provider);
  window.history.replaceState(null, "", "/");
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: PLACEHOLDER, ...(options.embeddings ? { [AI_KEY_VARS.ollama]: PLACEHOLDER } : {}) }),
    ...(task || options.embeddings ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ ...(task ? { "cv-generation": task } : {}), ...(options.embeddings ? { embedding: { provider: "ollama", model: "fake-embed", enabled: true, costLimitUsd: 0 } } : {}) }) } : {}),
  });
  const profileStore = options.profileStore ?? profileStoreOn(memoryDocumentStore());
  if (!noProfile && !options.profileStore) await profileStore.save(profile());
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} profileStore={profileStore} {...(options.withoutVersionStore ? {} : { cvVersionStore })} {...(options.applicationStore ? { applicationStore: options.applicationStore } : {})} createAiProvider={factory} loadText={async () => POSTING_TEXT} plugins={[]} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return { root: container, fake, factory, cvVersionStore, profileStore };
}

const openDetail = async (root: HTMLElement) => {
  act(() => root.querySelector<HTMLElement>("tbody tr")!.click());
  await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
};
const button = (root: HTMLElement) => root.querySelector<HTMLButtonElement>("button.tailor-cv-button");
const ready = (root: HTMLElement) => vi.waitFor(() => expect(button(root)?.disabled).toBe(false));
const generated = async (root: HTMLElement) => {
  act(() => button(root)!.click());
  await vi.waitFor(() => expect(root.querySelector(".cv-result")).not.toBeNull());
};


const panel = (root: HTMLElement) => root.querySelector<HTMLElement>(".cv-result")!;
const settled = (root: HTMLElement) => vi.waitFor(() => expect(root.querySelectorAll("li.cv-line[data-status='pending']")).toHaveLength(0));
const editor = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-part=cv-editor]")!;
const openEditor = async (root: HTMLElement) => {
  act(() => root.querySelector<HTMLButtonElement>(".cv-edit-button")!.click());
  await vi.waitFor(() => expect(editor(root)).not.toBeNull());
  await settled(root);
};
const lineItems = (root: HTMLElement) => [...editor(root).querySelectorAll<HTMLElement>("li.cv-line")];
const type = async (input: HTMLTextAreaElement | HTMLInputElement, value: string) => {
  input.value = value;
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const press = (root: HTMLElement, selector: string) => act(() => root.querySelector<HTMLButtonElement>(selector)!.click());
const lineTexts = (root: HTMLElement) => lineItems(root).map((item) => item.querySelector("textarea")!.value);

async function started0(applicationStore?: ApplicationStore) {
  const mounted = await mount(applicationStore ? { applicationStore } : {});
  await openDetail(mounted.root);
  await ready(mounted.root);
  await generated(mounted.root);
  await settled(mounted.root);
  return mounted;
}
const started = () => started0();

describe("editing the generated CV", () => {
  it("marks a line unsupported after an edit adds a term its facts lack, and clears the mark when it is reworded", async () => {
    const { root } = await started();
    await openEditor(root);
    expect(lineItems(root)[0]?.getAttribute("data-status")).toBe("supported");

    await type(lineItems(root)[0]!.querySelector("textarea")!, "Team Lead with six years of Kubernetes.");
    await vi.waitFor(() => expect(lineItems(root)[0]?.getAttribute("data-status")).toBe("unsupported"));
    expect(lineItems(root)[0]?.textContent).toContain("Not in its facts");
    expect(editor(root).querySelector("[data-part=editor-attention]")?.textContent).toContain("2 lines are marked unsupported");

    await type(lineItems(root)[0]!.querySelector("textarea")!, "Team Lead with six years of TypeScript.");
    await vi.waitFor(() => expect(lineItems(root)[0]?.getAttribute("data-status")).toBe("supported"));
    expect(editor(root).querySelector("[data-part=editor-attention]")?.textContent).toContain("1 line is marked unsupported");
  });

  it("clears the mark of a line that is removed", async () => {
    const { root } = await started();
    await openEditor(root);
    expect(lineTexts(root)).toHaveLength(3);
    const marked = lineItems(root).findIndex((item) => item.getAttribute("data-status") === "unsupported");
    expect(marked).toBe(2);
    press(lineItems(root)[marked]!, "[data-action=remove]");
    await vi.waitFor(() => expect(lineItems(root)).toHaveLength(2));
    await settled(root);
    expect(editor(root).querySelector("[data-part=editor-attention]")?.textContent).toContain("No line is marked unsupported");
  });

  it("moves lines and sections", async () => {
    const { root } = await started();
    await openEditor(root);
    press(lineItems(root)[2]!, "[data-action=up]");
    await vi.waitFor(() => expect(lineTexts(root)[1]).toBe("Ran Kubernetes clusters."));
    expect(lineTexts(root)).toEqual(["Team Lead with six years of TypeScript.", "Ran Kubernetes clusters.", "Led a team of engineers at Marblefield Example AG."]);
    press(editor(root), "[data-action=section-down]");
    await vi.waitFor(() => expect([...editor(root).querySelectorAll("h5")].map((h) => h.firstChild?.textContent)).toEqual(["Experience", "Summary"]));
    expect(lineTexts(root)[0]).toBe("Ran Kubernetes clusters.");
  });

  it("adds a line with a fact chosen from the profile", async () => {
    const { root } = await started();
    await openEditor(root);
    const add = editor(root).querySelector("[data-part=add-line]") as HTMLElement;
    expect(add.querySelector<HTMLButtonElement>("[data-action=add]")!.disabled).toBe(true);
    const select = add.querySelector<HTMLSelectElement>("select[data-field=fact]")!;
    expect([...select.options].map((option) => option.value)).toContain("skill-ts");
    select.value = "skill-ts";
    await act(async () => {
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await type(add.querySelector<HTMLInputElement>("input[data-field=text]")!, "Builds tools in TypeScript.");
    press(add, "[data-action=add]");
    await vi.waitFor(() => expect(lineTexts(root)).toContain("Builds tools in TypeScript."));
    await settled(root);
    const item = lineItems(root).find((one) => one.querySelector("textarea")!.value === "Builds tools in TypeScript.")!;
    expect(item.querySelector("[data-fact-id=skill-ts]")).not.toBeNull();
    expect(item.getAttribute("data-status")).toBe("supported");
  });

  it("confirms an unsupported line, saves it in a new version and shows the confirmation", async () => {
    const { root, cvVersionStore, fake } = await started();
    await openEditor(root);
    const marked = lineItems(root)[2]!;
    press(marked, "[data-action=confirm]");
    await vi.waitFor(() => expect(lineItems(root)[2]?.getAttribute("data-confirmed")).toBe("true"));
    expect(lineItems(root)[2]?.querySelector("[data-part=confirmed]")?.textContent).toBe("Confirmed by you");
    expect(editor(root).querySelector("[data-part=editor-attention]")?.textContent).toContain("No line is marked unsupported");

    press(editor(root), "[data-action=save]");
    await vi.waitFor(() => expect(editor(root).querySelector("[data-part=export-saved]")).not.toBeNull());
    expect(editor(root).querySelector<HTMLButtonElement>("[data-action=cancel]")!.textContent).toBe("Close");
    press(editor(root), "[data-action=cancel]");
    await vi.waitFor(() => expect(root.querySelector(".cv-result .cv-edit-button")).not.toBeNull());
    const versions = await cvVersionStore.forPosting("fakeboard:b1");
    expect(versions).toHaveLength(2);
    expect(versions[0]?.confirmedLines).toEqual([{ section: 1, line: 1 }]);
    expect(versions[1]?.confirmedLines).toEqual([]);
    await vi.waitFor(() => expect(panel(root).querySelector("li.cv-line[data-confirmed=true] [data-part=confirmed]")).not.toBeNull());
    expect(panel(root).querySelector("[data-part=confirmed-note]")?.textContent).toContain("1 unsupported line was confirmed");
    expect(fake.requests).toHaveLength(1);
  });

  it("takes the confirmation back when the line is reworded", async () => {
    const { root } = await started();
    await openEditor(root);
    press(lineItems(root)[2]!, "[data-action=confirm]");
    await vi.waitFor(() => expect(lineItems(root)[2]?.getAttribute("data-confirmed")).toBe("true"));
    await type(lineItems(root)[2]!.querySelector("textarea")!, "Ran Kubernetes and Terraform clusters.");
    await vi.waitFor(() => expect(lineItems(root)[2]?.getAttribute("data-status")).toBe("unsupported"));
    expect(lineItems(root)[2]?.getAttribute("data-confirmed")).toBeNull();
  });

  it("keeps the earlier version readable after each save", async () => {
    const { root, cvVersionStore } = await started();
    await openEditor(root);
    await type(lineItems(root)[0]!.querySelector("textarea")!, "Team Lead, edited.");
    await settled(root);
    press(editor(root), "[data-action=save]");
    await vi.waitFor(() => expect(editor(root).querySelector("[data-part=export-saved]")).not.toBeNull());
    press(editor(root), "[data-action=cancel]");
    await vi.waitFor(() => expect(root.querySelector("[data-part=versions]")).not.toBeNull());
    expect(panel(root).textContent).toContain("Team Lead, edited.");
    const versions = await cvVersionStore.forPosting("fakeboard:b1");
    expect(versions.map((version) => version.cv.sections[0]?.lines[0]?.text)).toEqual(["Team Lead, edited.", "Team Lead with six years of TypeScript."]);

    press(panel(root), "[data-part=versions] [data-action=show-version]");
    await vi.waitFor(() => expect(panel(root).textContent).toContain("Team Lead with six years of TypeScript."));
    expect(panel(root).textContent).not.toContain("Team Lead, edited.");
  });

  it("cancels without saving, and the editor texts are German in German", async () => {
    const { root, cvVersionStore } = await started();
    await openEditor(root);
    press(editor(root), "[data-action=cancel]");
    await vi.waitFor(() => expect(root.querySelector("[data-part=cv-editor]")).toBeNull());
    expect(await cvVersionStore.forPosting("fakeboard:b1")).toHaveLength(1);

    const german = await mount({ messages: de });
    await openDetail(german.root);
    await ready(german.root);
    await generated(german.root);
    await settled(german.root);
    expect(german.root.querySelector(".cv-edit-button")?.textContent).toBe("Lebenslauf bearbeiten");
    await openEditor(german.root);
    expect(editor(german.root).querySelector("[data-action=save]")?.textContent).toBe("Als neue Version speichern");
  });
});

describe("exporting the edited CV", () => {
  const saved: { name: string; blob: Blob }[] = [];
  let pending: Blob | undefined;
  const stubDownloads = () => {
    saved.length = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      pending = blob as Blob;
      return "blob:placeholder";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, blob: pending! });
    });
  };
  const exportButton = (root: HTMLElement, kind: "docx" | "pdf") => editor(root).querySelector<HTMLButtonElement>(`[data-action=export-${kind}]`)!;
  const head = async (blob: Blob, length: number) => new TextDecoder("latin1").decode(await new Response(blob.slice(0, length)).arrayBuffer());
  afterEach(() => vi.restoreAllMocks());

  it("blocks both exports and names the unsupported line until it is confirmed, then downloads a DOCX and a PDF", async () => {
    stubDownloads();
    const { root } = await started();
    await openEditor(root);
    expect(exportButton(root, "docx").disabled).toBe(true);
    expect(exportButton(root, "pdf").disabled).toBe(true);
    const blocked = editor(root).querySelector("[data-part=export-blocked]");
    expect(blocked?.textContent).toContain("Export is blocked until this unsupported line");
    expect(blocked?.textContent).toContain("Ran Kubernetes clusters.");
    expect(editor(root).querySelector("[data-part=export-hint]")?.textContent).toContain("upload it to Google Drive");

    press(lineItems(root)[2]!, "[data-action=confirm]");
    await vi.waitFor(() => expect(editor(root).querySelector("[data-part=export-blocked]")).toBeNull());
    // The confirmation is a change that is not saved yet, so the export stays off, with its reason.
    expect(exportButton(root, "docx").disabled).toBe(true);
    expect(exportButton(root, "pdf").disabled).toBe(true);
    expect(editor(root).querySelector("[data-part=export-unsaved]")?.textContent).toContain("not saved");

    await settled(root);
    press(editor(root), "[data-action=save]");
    await vi.waitFor(() => expect(exportButton(root, "docx").disabled).toBe(false));
    expect(exportButton(root, "pdf").disabled).toBe(false);
    expect(editor(root).querySelector("[data-part=export-unsaved]")).toBeNull();
    expect(editor(root).querySelector("[data-part=export-saved]")).not.toBeNull();

    press(editor(root), "[data-action=export-docx]");
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    press(editor(root), "[data-action=export-pdf]");
    await vi.waitFor(() => expect(saved).toHaveLength(2));
    expect(saved.map(({ name }) => name)).toEqual(["cv.docx", "cv.pdf"]);
    expect(await head(saved[0]!.blob, 2)).toBe("PK");
    expect(saved[0]!.blob.type).toContain("wordprocessingml");
    expect(await head(saved[1]!.blob, 5)).toBe("%PDF-");
  });

  it("keeps the export off after an unsaved edit and exports the saved version after saving", async () => {
    stubDownloads();
    const { root, cvVersionStore } = await started();
    await openEditor(root);
    press(lineItems(root)[2]!, "[data-action=confirm]");
    await vi.waitFor(() => expect(lineItems(root)[2]?.getAttribute("data-confirmed")).toBe("true"));
    press(editor(root), "[data-action=save]");
    await vi.waitFor(() => expect(exportButton(root, "pdf").disabled).toBe(false));

    await type(lineItems(root)[0]!.querySelector("textarea")!, "Team Lead, edited once.");
    await settled(root);
    expect(exportButton(root, "docx").disabled).toBe(true);
    expect(exportButton(root, "pdf").disabled).toBe(true);
    expect(editor(root).querySelector("[data-part=export-unsaved]")).not.toBeNull();
    press(editor(root), "[data-action=export-pdf]");
    expect(saved).toHaveLength(0);

    // Changing it back to the saved text makes the draft the saved version again.
    await type(lineItems(root)[0]!.querySelector("textarea")!, "Team Lead with six years of TypeScript.");
    await vi.waitFor(() => expect(exportButton(root, "pdf").disabled).toBe(false));

    await type(lineItems(root)[0]!.querySelector("textarea")!, "Team Lead, edited twice.");
    await settled(root);
    press(editor(root), "[data-action=save]");
    await vi.waitFor(() => expect(exportButton(root, "pdf").disabled).toBe(false));
    const stored = await cvVersionStore.forPosting("fakeboard:b1");
    expect(stored[0]?.cv.sections[0]?.lines[0]?.text).toBe("Team Lead, edited twice.");
    press(editor(root), "[data-action=export-pdf]");
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(await new Response(saved[0]!.blob).arrayBuffer())), { mergePages: true });
    expect(text).toContain("Team Lead, edited twice.");
    expect(text).not.toContain("edited once");
  });

  it("links the edited version to the application when it is exported, not the first generated one", async () => {
    stubDownloads();
    const applicationStore = applicationStoreOn(memoryDocumentStore());
    await applicationStore.create(applicationFor({ snapshot: { id: "fakeboard:b1", sourceId: "fakeboard", source: "Fake Board", company: "Brightloom Example GmbH", title: "Fleet Tools Lead", locations: ["Berlin"], workModel: "hybrid", remote: false, url: "https://fakeboard.invalid/b1" }, text: POSTING_TEXT, appliedOn: "2026-12-01" }));
    const { root, cvVersionStore } = await started0(applicationStore);
    const [generatedVersion] = await cvVersionStore.forPosting("fakeboard:b1");
    // Generating links the first version, because the application had no CV.
    expect((await applicationStore.get("fakeboard:b1"))?.cvVersionId).toBe(generatedVersion?.id);

    await openEditor(root);
    press(lineItems(root)[2]!, "[data-action=confirm]");
    await vi.waitFor(() => expect(lineItems(root)[2]?.getAttribute("data-confirmed")).toBe("true"));
    await type(lineItems(root)[0]!.querySelector("textarea")!, "Team Lead, edited for the application.");
    await settled(root);
    press(editor(root), "[data-action=save]");
    await vi.waitFor(() => expect(exportButton(root, "pdf").disabled).toBe(false));
    // Saving alone keeps the link as it was; only the export chooses the version.
    expect((await applicationStore.get("fakeboard:b1"))?.cvVersionId).toBe(generatedVersion?.id);

    press(editor(root), "[data-action=export-pdf]");
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    const edited = (await cvVersionStore.forPosting("fakeboard:b1")).find((version) => version.id !== generatedVersion?.id);
    await vi.waitFor(async () => expect((await applicationStore.get("fakeboard:b1"))?.cvVersionId).toBe(edited?.id));
    expect(edited?.cv.sections[0]?.lines[0]?.text).toBe("Team Lead, edited for the application.");
  });

  it("does not export a CV that is shown but not stored", async () => {
    stubDownloads();
    const mounted = await mount({ withoutVersionStore: true });
    await openDetail(mounted.root);
    await ready(mounted.root);
    await generated(mounted.root);
    await settled(mounted.root);
    await openEditor(mounted.root);
    press(lineItems(mounted.root)[2]!, "[data-action=confirm]");
    await vi.waitFor(() => expect(lineItems(mounted.root)[2]?.getAttribute("data-confirmed")).toBe("true"));
    expect(exportButton(mounted.root, "pdf").disabled).toBe(true);
    expect(editor(mounted.root).querySelector("[data-part=export-unsaved]")).not.toBeNull();
    await settled(mounted.root);
    press(editor(mounted.root), "[data-action=save]");
    await vi.waitFor(() => expect(editor(mounted.root).querySelector("[data-part=export-not-stored]")?.textContent).toContain("not saved"));
    expect(exportButton(mounted.root, "pdf").disabled).toBe(true);
    expect(editor(mounted.root).querySelector("[data-part=export-saved]")).toBeNull();
  });

  it("allows the export again after the line is reworded to a supported text", async () => {
    stubDownloads();
    const { root } = await started();
    await openEditor(root);
    await type(lineItems(root)[2]!.querySelector("textarea")!, "Led a team of engineers.");
    await vi.waitFor(() => expect(editor(root).querySelector("[data-part=export-blocked]")).toBeNull());
    expect(exportButton(root, "docx").disabled).toBe(true);
    press(editor(root), "[data-action=save]");
    await vi.waitFor(() => expect(exportButton(root, "docx").disabled).toBe(false));
  });

  it("shows the hint and the blocked reason in German", async () => {
    const german = await mount({ messages: de });
    await openDetail(german.root);
    await ready(german.root);
    await generated(german.root);
    await settled(german.root);
    await openEditor(german.root);
    expect(exportButton(german.root, "docx").textContent).toBe("Als DOCX exportieren");
    expect(exportButton(german.root, "docx").disabled).toBe(true);
    expect(editor(german.root).querySelector("[data-part=export-blocked]")?.textContent).toContain("Der Export ist gesperrt");
    expect(editor(german.root).querySelector("[data-part=export-hint]")?.textContent).toContain("Google Drive hoch");
  });

  it("says why a PDF cannot be made from a character its font lacks", async () => {
    stubDownloads();
    const { root } = await started();
    await openEditor(root);
    await type(lineItems(root)[0]!.querySelector("textarea")!, "Team Lead with six years of TypeScript in Łódź.");
    await vi.waitFor(() => expect(lineItems(root)[2]?.querySelector("[data-action=confirm]")).not.toBeNull());
    press(lineItems(root)[2]!, "[data-action=confirm]");
    await settled(root);
    press(editor(root), "[data-action=save]");
    await vi.waitFor(() => expect(exportButton(root, "pdf").disabled).toBe(false));
    press(editor(root), "[data-action=export-pdf]");
    await vi.waitFor(() => expect(editor(root).querySelector("[data-part=export] .problem")?.textContent).toContain("could not be exported"));
    expect(saved).toHaveLength(0);
  });
});

describe("the embedding stage in the CV editor", () => {
  it("checks an edited line outside the skill list by similarity", async () => {
    const outside = JSON.stringify({ sections: [{ kind: "experience", lines: [{ text: "Mentored junior engineers.", factIds: ["pos-lead"] }] }] });
    // The vectors of a line and its fact: the same direction in the two checks before the edit (the CV, then the editor), orthogonal after it.
    const same = { vectors: [[1, 0], [1, 0]] };
    const apart = { vectors: [[1, 0], [0, 1]] };
    const { root } = await mount({ answers: [outside], embeddings: [same, same, apart, apart, apart, apart, apart, apart] });
    await openDetail(root);
    await ready(root);
    await generated(root);
    await settled(root);
    await openEditor(root);
    await vi.waitFor(() => expect(lineItems(root)[0]?.getAttribute("data-status")).toBe("similar"));

    await type(lineItems(root)[0]!.querySelector("textarea")!, "Organised quarterly planning.");
    await vi.waitFor(() => expect(lineItems(root)[0]?.getAttribute("data-status")).toBe("unsupported"));
    expect(lineItems(root)[0]?.textContent).toContain("little in common with its facts");
  });
});
