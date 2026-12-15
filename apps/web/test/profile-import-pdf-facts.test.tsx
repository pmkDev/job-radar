// @vitest-environment happy-dom
import { render } from "preact";
import { fakeAiProvider, parseProfile, PROFILE_SCHEMA_VERSION, suggestedAiModel, type AiCapabilities, type Profile, type StructuredRequest } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiProviderFactory } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { indexedDbProfileStore } from "../src/indexeddb-profile-store.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { MAX_CV_PDF_BYTES } from "../src/profile-import.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const PLACEHOLDER = "placeholder-ai-key";
const plugins = [fakeBoard("fakeboard", "Fake Board")];
const WITH_PDF: AiCapabilities = { structuredOutput: true, pdfInput: true, embeddings: false, webSearch: false };
const TEXT_ONLY: AiCapabilities = { ...WITH_PDF, pdfInput: false };

/** A tiny PDF made up here: one page with an invented line of text. It is not a real CV. */
function tinyPdf(): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length 52 >>\nstream\nBT /F1 12 Tf 10 50 Td (Jordan Beispiel, invented) Tj ET\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

const pdfFile = (name = "cv-example.pdf") => new File([tinyPdf() as BlobPart], name, { type: "application/pdf" });

/** What the model answers for the invented PDF. */
const CV_ANSWER = {
  positions: [{ title: "Teamleiter Plattform", company: "Beispiel Software GmbH", start: "2021-03", end: null, summary: null, achievements: [], uncertain: false }],
  skills: [{ name: "TypeScript", years: 8, lastUsedYear: null, uncertain: false }],
  languages: [],
  education: [],
  certifications: [],
  contact: [],
  seniority: null,
  yearsOfExperience: null,
};

/** What the model answers for the facts text: two repeats of saved skills, one new skill, one language. */
const FACTS_ANSWER = {
  positions: [],
  skills: [
    { name: "typescript", years: 3, lastUsedYear: null, uncertain: false },
    { name: "Mentoring", years: null, lastUsedYear: null, uncertain: true },
    { name: "Rust Lang", years: 1, lastUsedYear: null, uncertain: false },
  ],
  languages: [{ name: "Spanisch", level: "B1", uncertain: true }],
  education: [],
  certifications: [],
  contact: [],
};

const saved = (): Profile =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "earlier-profile",
    profileVersion: 4,
    master: {
      positions: [{ id: "pos-lead", title: "Lead", company: "Beispiel Software GmbH", start: "2020-01", achievements: ["Released often"] }],
      skills: [
        { id: "skill-typescript", name: "TypeScript", years: 8 },
        { id: "skill-rust-lang", name: "Rust-Lang" },
      ],
      languages: [],
      education: [],
      certifications: [],
      contact: [],
    },
    variants: [{ id: "management", label: "Management", targetRole: "Head of Platform", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead", "skill-typescript"] }],
  });

let container: HTMLElement | undefined;

function storage(provider: "anthropic" | "gemini" | "ollama" = "anthropic") {
  return memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS[provider]]: PLACEHOLDER }),
    [AI_TASKS_STORAGE_KEY]: JSON.stringify({ "cv-extraction": { provider, model: suggestedAiModel("cv-extraction", provider)!, enabled: true, costLimitUsd: 0.5 } }),
  });
}

function scripted(answers: readonly unknown[], capabilities: AiCapabilities = WITH_PDF) {
  const fake = fakeAiProvider({ capabilities, structured: answers.map((answer) => JSON.stringify(answer)) });
  return { fake, factory: vi.fn<AiProviderFactory>(() => fake.provider) };
}

async function mount(options: { factory: AiProviderFactory; provider?: "anthropic" | "gemini" | "ollama"; store?: ReturnType<typeof indexedDbProfileStore>; messages?: Messages }) {
  const { factory, provider = "anthropic", store = indexedDbProfileStore(new IDBFactory()), messages = en } = options;
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={messages}
      storage={storage(provider)}
      markStore={memoryMarkStore()}
      plugins={plugins}
      profileStore={store}
      newProfileId={() => "profile-for-tests"}
      createAiProvider={factory}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  // A saved profile opens the editor; these tests are about the import, so they switch to it as a user would.
  const saved = await store.load().catch(() => undefined);
  const dialog = await openSettings(container, "profile", messages);
  if (saved) {
    await vi.waitFor(() => expect(dialog.querySelector(".profile-import")?.getAttribute("data-stage")).toBe("edit"));
    dialog.querySelector<HTMLButtonElement>('[data-mode-button="cv"]')!.click();
    await vi.waitFor(() => expect(dialog.querySelector(".profile-import")?.getAttribute("data-stage")).toBe("paste"));
  }
  return { store, dialog, messages };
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
const radio = (dialog: HTMLElement, value: string) => dialog.querySelector<HTMLInputElement>(`input[name="cv-source"][value="${value}"]`)!;
const factIds = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLElement>("[data-fact]")].map((element) => element.getAttribute("data-fact"));

function choosePdf(dialog: HTMLElement, file: File): void {
  const field = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(field, "files", { value: [file], configurable: true });
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

function type(element: HTMLTextAreaElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

const startFacts = async (dialog: HTMLElement, text = "Seit Mai 2022 leite ich einen Mentoring-Kreis und spreche etwas Spanisch.") => {
  dialog.querySelector<HTMLButtonElement>('[data-mode-button="facts"]')!.click();
  await vi.waitFor(() => expect(dialog.querySelector(".profile-facts textarea")).not.toBeNull());
  type(dialog.querySelector<HTMLTextAreaElement>(".profile-facts textarea")!, text);
  await vi.waitFor(() => expect(button(dialog, en.setup.dialog.profile.extractFacts).disabled).toBe(false));
};

describe("the profile page: import a CV from a PDF", () => {
  it("leads from a PDF to the review: the notice names the provider and the file, and nothing is sent before it is confirmed", async () => {
    const { fake, factory } = scripted([CV_ANSWER]);
    const { store, dialog } = await mount({ factory });

    radio(dialog, "pdf").checked = true;
    radio(dialog, "pdf").dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(dialog.querySelector('input[type="file"]')).not.toBeNull());
    expect(radio(dialog, "pdf").disabled).toBe(false);
    expect(dialog.querySelector('[data-hint="pdf-unavailable"]')).toBeNull();

    choosePdf(dialog, pdfFile());
    await vi.waitFor(() => expect(dialog.querySelector("[data-file-ready]")?.textContent).toContain("cv-example.pdf"));
    button(dialog, en.setup.dialog.profile.extract).click();
    await waitForStage(dialog, "confirm");

    const notice = dialog.querySelector("[data-notice=send]")?.textContent ?? "";
    expect(notice).toContain("Anthropic");
    expect(notice).toContain("cv-example.pdf");
    expect(notice).toContain("file");
    expect(fake.requests).toHaveLength(0);
    await expect(store.load()).resolves.toBeUndefined();

    button(dialog, en.setup.dialog.profile.confirmSendFile("Anthropic")).click();
    await waitForStage(dialog, "review");
    const [request] = fake.requests as StructuredRequest[];
    expect(request?.document?.mediaType).toBe("application/pdf");
    expect(atob(request!.document!.base64)).toBe(new TextDecoder().decode(tinyPdf()));
    expect(request?.prompt).not.toContain("<cv>");
    await expect(store.load()).resolves.toBeUndefined();

    button(dialog, en.setup.dialog.profile.save).click();
    await waitForStage(dialog, "saved");
    expect((await store.load())?.master.positions.map(({ id }) => id)).toEqual(["pos-teamleiter-plattform-beispiel-software-gmbh"]);
  });

  it("does not offer the PDF with a provider that cannot read it and points to pasting the text", async () => {
    const { fake, factory } = scripted([CV_ANSWER], TEXT_ONLY);
    const { dialog } = await mount({ factory, provider: "ollama" });

    expect(radio(dialog, "pdf").disabled).toBe(true);
    expect(radio(dialog, "text").checked).toBe(true);
    expect(dialog.querySelector('[data-hint="pdf-unavailable"]')?.textContent).toBe(en.setup.dialog.profile.pdfUnavailable("Ollama"));
    expect(en.setup.dialog.profile.pdfUnavailable("Ollama")).toContain("Paste the CV as text");
    expect(dialog.querySelector('input[type="file"]')).toBeNull();
    expect(dialog.querySelector(".profile-cv textarea")).not.toBeNull();

    // The paste route still works.
    type(dialog.querySelector<HTMLTextAreaElement>(".profile-cv textarea")!, "Invented CV text.");
    await vi.waitFor(() => expect(button(dialog, en.setup.dialog.profile.extract).disabled).toBe(false));
    button(dialog, en.setup.dialog.profile.extract).click();
    await waitForStage(dialog, "confirm");
    button(dialog, en.setup.dialog.profile.confirmSend("Ollama")).click();
    await waitForStage(dialog, "review");
    expect((fake.requests[0] as StructuredRequest).document).toBeUndefined();
  });

  it.each([
    ["a text file", new File(["just some text"], "notes.txt", { type: "text/plain" }), "not-pdf"],
    ["a text file with a .pdf name", new File(["just some text"], "cv.pdf", { type: "application/pdf" }), "not-pdf"],
    ["an empty file", new File([], "cv.pdf", { type: "application/pdf" }), "empty"],
    ["a file that is too large", new File([new Uint8Array(MAX_CV_PDF_BYTES + 1)], "big.pdf", { type: "application/pdf" }), "too-large"],
  ])("rejects %s with a clear message before anything is sent", async (_name, file, problem) => {
    const { fake, factory } = scripted([CV_ANSWER]);
    const { dialog } = await mount({ factory });
    radio(dialog, "pdf").checked = true;
    radio(dialog, "pdf").dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(dialog.querySelector('input[type="file"]')).not.toBeNull());

    choosePdf(dialog, file);
    await vi.waitFor(() => expect(dialog.querySelector(`[data-file-problem="${problem}"]`)).not.toBeNull());
    expect(dialog.querySelector('[data-file-problem]')?.textContent).toBe(en.setup.dialog.profile.fileProblems[problem as "not-pdf"](MAX_CV_PDF_BYTES / (1024 * 1024)));
    expect(button(dialog, en.setup.dialog.profile.extract).disabled).toBe(true);
    expect(dialog.querySelector("[data-file-ready]")).toBeNull();
    expect(fake.requests).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();
  });
});

describe("the profile page: add facts in free text", () => {
  it("adds new facts to the saved profile after the review: new ids, a raised version, existing facts untouched", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    const before = await store.save(saved());
    const { fake, factory } = scripted([FACTS_ANSWER]);
    const { dialog } = await mount({ factory, store });
    await vi.waitFor(() => expect(dialog.textContent).toContain(en.setup.dialog.profile.savedProfile(before.profileVersion, 1, 2)));

    await startFacts(dialog);
    button(dialog, en.setup.dialog.profile.extractFacts).click();
    await waitForStage(dialog, "confirm");
    // The same provider notice applies; nothing is sent or saved before it is confirmed.
    expect(dialog.querySelector("[data-notice=send]")?.textContent).toBe(en.setup.dialog.profile.noticeFacts("Anthropic", suggestedAiModel("cv-extraction", "anthropic")!));
    expect(fake.requests).toHaveLength(0);
    button(dialog, en.setup.dialog.profile.confirmSendFacts("Anthropic")).click();
    await waitForStage(dialog, "review");

    // Only new facts are in the review. The model's repeats of two saved skills (TypeScript, and Rust-Lang written
    // with a space) are left out and counted.
    expect(factIds(dialog).sort()).toEqual(["lang-spanisch", "skill-mentoring"]);
    expect(dialog.textContent).toContain(en.setup.dialog.profile.skippedDuplicates(2));
    await expect(store.load()).resolves.toEqual(before);

    button(dialog, en.setup.dialog.profile.save).click();
    await waitForStage(dialog, "saved");
    const after = (await store.load())!;
    expect(after.profileVersion).toBeGreaterThan(before.profileVersion);
    expect(after.profileId).toBe(before.profileId);
    expect(after.master.positions).toEqual(before.master.positions);
    expect(after.master.skills.slice(0, before.master.skills.length)).toEqual(before.master.skills);
    expect(after.master.skills.map(({ id }) => id)).toContain("skill-mentoring");
    expect(after.master.languages.map(({ id }) => id)).toEqual(["lang-spanisch"]);
    expect(after.variants).toEqual(before.variants);
    expect(JSON.stringify(after)).not.toContain("uncertain");
    // Ids are unique across the whole profile.
    const ids = Object.values(after.master).flatMap((facts) => facts.map(({ id }: { id: string }) => id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("leaves the stored profile unchanged when the review is declined", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    const before = await store.save(saved());
    const { factory } = scripted([FACTS_ANSWER]);
    const { dialog } = await mount({ factory, store });
    await startFacts(dialog);
    button(dialog, en.setup.dialog.profile.extractFacts).click();
    await waitForStage(dialog, "confirm");
    button(dialog, en.setup.dialog.profile.confirmSendFacts("Anthropic")).click();
    await waitForStage(dialog, "review");

    button(dialog, en.setup.dialog.profile.discard).click();
    await waitForStage(dialog, "paste");
    await expect(store.load()).resolves.toEqual(before);
  });

  it("does not add facts to a profile that was saved while the review was open", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    const before = await store.save(saved());
    const { factory } = scripted([FACTS_ANSWER]);
    const { dialog } = await mount({ factory, store });
    await startFacts(dialog);
    button(dialog, en.setup.dialog.profile.extractFacts).click();
    await waitForStage(dialog, "confirm");
    button(dialog, en.setup.dialog.profile.confirmSendFacts("Anthropic")).click();
    await waitForStage(dialog, "review");
    const newer = await store.save({ ...before, master: { ...before.master, skills: [...before.master.skills, { id: "skill-mentoring", name: "Coaching" }] } });

    button(dialog, en.setup.dialog.profile.save).click();
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(en.setup.dialog.profile.addedChangedMeanwhile));
    expect(button(dialog, en.setup.dialog.profile.save).disabled).toBe(true);
    await expect(store.load()).resolves.toEqual(newer);
  });

  it("starts a profile from the facts when none is saved", async () => {
    const { factory } = scripted([FACTS_ANSWER]);
    const { dialog, store } = await mount({ factory });
    await startFacts(dialog);
    button(dialog, en.setup.dialog.profile.extractFacts).click();
    await waitForStage(dialog, "confirm");
    button(dialog, en.setup.dialog.profile.confirmSendFacts("Anthropic")).click();
    await waitForStage(dialog, "review");
    button(dialog, en.setup.dialog.profile.save).click();
    await waitForStage(dialog, "saved");
    expect(await store.load()).toMatchObject({ profileId: "profile-for-tests" });
  });

  it("has the PDF and facts texts in German as well", async () => {
    const store = indexedDbProfileStore(new IDBFactory());
    await store.save(saved());
    const { factory } = scripted([CV_ANSWER, FACTS_ANSWER]);
    const { dialog } = await mount({ factory, store, messages: de });
    const text = de.setup.dialog.profile;

    radio(dialog, "pdf").checked = true;
    radio(dialog, "pdf").dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(dialog.querySelector('input[type="file"]')).not.toBeNull());
    choosePdf(dialog, new File(["not a pdf"], "x.pdf", { type: "application/pdf" }));
    await vi.waitFor(() => expect(dialog.querySelector("[data-file-problem]")?.textContent).toBe(text.fileProblems["not-pdf"](10)));
    choosePdf(dialog, pdfFile());
    await vi.waitFor(() => expect(dialog.querySelector("[data-file-ready]")?.textContent).toBe(text.pdfReady("cv-example.pdf")));
    button(dialog, text.extract).click();
    await waitForStage(dialog, "confirm");
    expect(dialog.querySelector("[data-notice=send]")?.textContent).toBe(text.noticeFile("Anthropic", suggestedAiModel("cv-extraction", "anthropic")!, "cv-example.pdf"));
    button(dialog, text.back).click();
    await waitForStage(dialog, "paste");

    dialog.querySelector<HTMLButtonElement>('[data-mode-button="facts"]')!.click();
    await vi.waitFor(() => expect(dialog.querySelector(".profile-facts textarea")).not.toBeNull());
    type(dialog.querySelector<HTMLTextAreaElement>(".profile-facts textarea")!, "Seit Mai 2022 leite ich einen Mentoring-Kreis.");
    await vi.waitFor(() => expect(button(dialog, text.extractFacts).disabled).toBe(false));
    button(dialog, text.extractFacts).click();
    await waitForStage(dialog, "confirm");
    expect(dialog.querySelector("[data-notice=send]")?.textContent).toBe(text.noticeFacts("Anthropic", suggestedAiModel("cv-extraction", "anthropic")!));
    button(dialog, text.confirmSendFacts("Anthropic")).click();
    await waitForStage(dialog, "review");
    expect(dialog.textContent).toContain(text.addedIntro);
  });
});
