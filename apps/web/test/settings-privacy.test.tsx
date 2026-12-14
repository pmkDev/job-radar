// @vitest-environment happy-dom
import { render } from "preact";
import { fakeAiProvider, type AiCapabilities } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiProviderFactory } from "../src/ai-keys.js";
import { App } from "../src/components/App.js";
import { POLICY_DOCS_URL } from "../src/components/SettingsPrivacy.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { indexedDbProfileStore } from "../src/indexeddb-profile-store.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { requestPersistentStorage, type PersistentStorage } from "../src/persistent-storage.js";
import { radarView, type RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];
const TEXT_ONLY: AiCapabilities = { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false };

let container: HTMLElement | undefined;

interface MountExtras {
  requestPersistence?: () => Promise<PersistentStorage>;
  load?: () => Promise<RadarView>;
}

async function mount(messages: Messages = en, factory?: AiProviderFactory, { requestPersistence, load }: MountExtras = {}) {
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: "placeholder-ai-key" }),
  });
  render(
    <App
      load={load ?? (async () => radarView(plugins, { jobs: [], sources: [] }))}
      messages={messages}
      storage={storage}
      markStore={memoryMarkStore()}
      plugins={plugins}
      profileStore={indexedDbProfileStore(new IDBFactory())}
      {...(factory ? { createAiProvider: factory } : {})}
      {...(requestPersistence ? { requestPersistence } : {})}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const rowOf = (page: HTMLElement, provider: string) => page.querySelector<HTMLElement>(`tr[data-provider="${provider}"]`)!;
const cells = (row: HTMLElement) => [...row.querySelectorAll("th, td")].map((cell) => cell.textContent);

describe("the Data and privacy page", () => {
  it("is a section of the settings and says there is no server and what stays in the browser", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");

    expect(dialog.querySelector("h3")?.textContent).toBe("Data and privacy");
    const page = dialog.querySelector<HTMLElement>(".privacy-page")!;
    const text = page.textContent ?? "";
    expect(text).toContain("There is no job-radar server, account or database");
    expect(text).toContain("IndexedDB (database job-radar-data)");
    expect(text).toContain("localStorage");
    expect(text).toContain("persistent storage");
    expect(text).toContain("more than 14 days old");
  });

  it("says where keys live: memory by default, plain text only when remembered, never exported", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";

    expect(text).toContain("AI keys stay in memory for this visit by default; a reload forgets them.");
    expect(text).toContain("in plain text, to this browser's localStorage");
    expect(text).toContain("never part of an export, the cache, a status or a message");
    expect(text).toContain("API keys are never part of it");
    expect(text).toContain("dedicated key with a spending limit");
    // The page names the button that exists in the AI providers section.
    expect(text).toContain(`"${en.setup.dialog.ai.remember}"`);
  });

  it("says what goes to the AI provider, and when", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";

    expect(text).toContain("your CV as pasted text or as a PDF file");
    expect(text).toContain("the facts of your profile without contact details");
    expect(text).toContain("nothing is sent until you confirm it");
    expect(text).toContain("straight to the provider you chose");
    expect(text).toContain("No mark, filter, note or pattern is sent to an AI provider");
  });

  it("says that the text of one posting and the facts of a variant go to the provider when you press Explain fit", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";

    expect(text).toContain('when you press "Explain fit" on a posting: the text of that one posting (its first 12,000 characters) and the facts of the role variant you chose, without contact details');
    expect(text).toContain("Nothing is sent before you press the button, and the list never sends a posting.");
    expect(text).toContain("no posting text other than the one you explain, tailor a CV for or draft an answer for");
    expect(text).toContain("the page asks before it sends");
  });

  it("says what a research sends to the provider: the company name and the research request, nothing else", async () => {
    // The German page carries the same item; it is read from the dictionary, as the settings dialog is opened by its English label.
    expect(de.setup.dialog.privacy.sent.items.some((item) => item.includes("„Arbeitgeber recherchieren“") && item.includes("kein Stellentext, kein Profil"))).toBe(true);
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";
    expect(text).toContain('when you press "Research employer" on a posting: the name of that one company and the research request');
    expect(text).toContain("no posting text, no profile, no personal data");
    expect(text).toContain("the provider has no web search as with Ollama");
  });

  it("names mail classification as an AI call with the redacted text as shown, nothing else of the mail, and no send before the press", async () => {
    expect(de.setup.dialog.privacy.sent.items.some((item) => item.includes("„Mail einordnen“") && item.includes("genau so, wie ihn die Vorschau zeigt") && item.includes("sonst nichts von der Mail") && item.includes("nur beim Druck auf den Knopf"))).toBe(true);
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";
    expect(text).toContain('when you press "Classify mail" in the dialog "Paste a mail"');
    expect(text).toContain("the text of the mail exactly as the preview shows it, after the local redaction");
    expect(text).toContain("and nothing else of the mail");
    expect(text).toContain('the task "Mail classification"');
    expect(text).toContain("Nothing is sent when you paste, redact or edit the mail, only when you press the button");
  });

  it("names the rejection summary as an AI call with titles, frozen texts and excerpts under aliases, no notes or company names, and no send before the press", async () => {
    expect(de.setup.dialog.privacy.sent.items.some((item) => item.includes("„Senden und zusammenfassen“") && item.includes("Alias statt der Firma") && item.includes("Notizen, Firmennamen, Links und Daten werden nicht gesendet"))).toBe(true);
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";
    expect(text).toContain('when you press "Send and summarise" under "Rejection patterns"');
    expect(text).toContain("each under an alias instead of the company");
    expect(text).toContain("Your notes, company names, links and dates are not sent.");
    expect(text).toContain('the task "Rejection summary"');
    expect(text).toContain('not before you press "Send and summarise"');
  });

  it("says that applications stay on the device with only class, day and excerpt of a mail, and that the artifact has no application log", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";

    expect(text).toContain("Your applications, in the same IndexedDB database");
    expect(text).toContain("only the class, the day and the short excerpt you picked, never the whole mail");
    expect(text).toContain("The claude.ai artifact has no application log");
    expect(text).toContain("there \"applied\" is only a mark, as before");
    expect(text).toContain("Your demotion patterns, and the suggested patterns you chose to ignore, in the browser's localStorage");
    expect(text).toContain("A whole mail is never sent or stored");
    expect(text).toContain("With Ollama as the provider of the task, the text stays on this device.");

    const german = de.setup.dialog.privacy;
    expect(german.browser.items.some((item) => item.includes("Deine Bewerbungen") && item.includes("nur die Klasse, der Tag und der kurze Auszug") && item.includes("kein Bewerbungsprotokoll"))).toBe(true);
    expect(german.browser.items.some((item) => item.includes("Abwertungsmuster"))).toBe(true);
    expect(german.sent.nothingElse).toContain("Eine ganze Mail wird nie gesendet oder gespeichert");
  });

  it("names CV versions and application answers: what stays in the browser, what a draft sends, what the export holds, in both languages", async () => {
    for (const messages of [en, de]) {
      const root = await mount(messages);
      const dialog = await openSettings(root, "privacy", messages);
      const page = dialog.querySelector(".privacy-page")?.textContent ?? "";
      const t = messages.setup.dialog.privacy;
      for (const item of [t.browser.items[2], t.browser.items[3], t.sent.items[3], t.sent.items[4]]) expect(page).toContain(item);
      expect(page).toContain(t.sent.nothingElse);
      expect(page).toContain(t.backup.body);
    }
    expect(en.setup.dialog.privacy.sent.items[4]).toContain('"Draft answer"');
    expect(de.setup.dialog.privacy.sent.items[4]).toContain("„Antwort entwerfen“");
    expect(en.setup.dialog.privacy.browser.items[3]).toContain("answers to application questions");
    expect(de.setup.dialog.privacy.backup.body).toContain("Antworten auf Bewerbungsfragen");
  });

  it("says that the judge sends nothing today", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";
    expect(text).toContain("no calibration exists yet, so it sends nothing today");
  });

  it("says that fit explanations stay in the browser and go into the export", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";

    expect(text).toContain("The fit explanations you asked for, in the same database");
    expect(text).toContain("shown again without a new request until the posting's text, your profile, the role variant, the prompt or the model changes");
    expect(text).toContain("your profile and role variants, fit explanations, applications (with their events, excerpts and notes), saved CV versions, saved answers to application questions, demotion patterns and ignored suggestions, the records of your AI calls, marks");
  });

  it("states that the AI-call records stay on the device, are shown and exported from the settings, are in the backup and are sent nowhere", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";

    expect(text).toContain("A record of each AI call (time, provider, model, task, prompt version, duration, tokens, estimated cost, retries, whether a cache answered and the error code; never the text of a request or an answer)");
    expect(text).toContain("\"Telemetry\" in these settings shows them as cost per month and task and as error rate and latency per task and provider, and exports them as a JSON file that stays on this device");
    expect(text).toContain("They are part of the backup. Nothing is sent anywhere, and job-radar has no telemetry export to another system.");
  });

  it("states the same about the AI-call records in German", async () => {
    const root = await mount(de);
    const dialog = await openSettings(root, "privacy", de);
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";

    expect(text).toContain("Ein Eintrag je KI-Aufruf (Zeit, Anbieter, Modell, Aufgabe, Prompt-Version");
    expect(text).toContain("„Telemetrie“ in diesen Einstellungen zeigt sie als Kosten je Monat und Aufgabe sowie als Fehlerrate und Latenz je Aufgabe und Anbieter und exportiert sie als JSON-Datei");
    expect(text).toContain("Sie sind Teil der Sicherung. Nichts wird irgendwohin gesendet, und job-radar hat keinen Telemetrie-Export in ein anderes System.");
  });

  it("says that the embedding step stays on the device and names the model download from Hugging Face", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";

    expect(text).toContain("The model in your browser");
    expect(text).toContain("downloaded once from huggingface.co");
    expect(text).toContain("pinned version");
    expect(text).toContain("do not leave it for this step");
    expect(text).toContain("the host of the browser model's weights");
    expect(text).toContain("does not switch to another provider by itself");
  });

  it("says the same in German", async () => {
    const root = await mount(de);
    const dialog = await openSettings(root, "privacy", de);
    const text = dialog.querySelector(".privacy-page")?.textContent ?? "";

    expect(text).toContain("Das Modell in deinem Browser");
    expect(text).toContain("einmal von huggingface.co");
    expect(text).toContain("verlassen es für diesen Schritt nicht");
  });

  it("lists every AI provider with where its requests go, whether it needs a key and what its adapter can do", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const page = dialog.querySelector<HTMLElement>(".privacy-page")!;

    expect(cells(rowOf(page, "anthropic"))).toEqual(["Anthropic", "api.anthropic.com", "required", "Structured output, PDF input, Web search"]);
    expect(cells(rowOf(page, "gemini"))).toEqual(["Gemini", "generativelanguage.googleapis.com", "required", "Structured output, PDF input, Embeddings, Web search"]);
    expect(cells(rowOf(page, "openai"))).toEqual(["OpenAI", "api.openai.com", "required", "Structured output, Embeddings"]);
    expect(cells(rowOf(page, "ollama"))).toEqual(["Ollama", "localhost:11434 (your computer)", "optional", "Structured output, Embeddings"]);
  });

  it("mentions the Content Security Policy and links to its documentation instead of repeating it", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");
    const link = dialog.querySelector<HTMLAnchorElement>(`.privacy-page a[href="${POLICY_DOCS_URL}"]`);

    expect(link?.textContent).toBe(en.setup.dialog.privacy.connections.docs);
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(dialog.querySelector(".privacy-page")?.textContent).toContain("Content Security Policy");
  });

  it("exists in German with the same providers and facts", async () => {
    const root = await mount(de);
    const dialog = await openSettings(root, "privacy", de);
    const page = dialog.querySelector<HTMLElement>(".privacy-page")!;
    const text = page.textContent ?? "";

    expect(dialog.querySelector("h3")?.textContent).toBe("Daten und Datenschutz");
    expect(text).toContain("Es gibt keinen job-radar-Server");
    expect(text).toContain("IndexedDB des Browsers (Datenbank job-radar-data)");
    expect(text).toContain("im Klartext in den localStorage");
    expect(text).toContain("API-Schlüssel sind nie darin");
    expect(text).toContain(`„${de.setup.dialog.ai.remember}“`);
    expect(cells(rowOf(page, "ollama"))).toEqual(["Ollama", "localhost:11434 (dein Rechner)", "optional", "Strukturierte Ausgabe, Embeddings"]);
    expect(cells(rowOf(page, "anthropic"))[1]).toBe("api.anthropic.com");
  });

  it("is found by the search in the settings", async () => {
    const root = await mount();
    const dialog = await openSettings(root);
    const search = dialog.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = "tracking";
    search.dispatchEvent(new Event("input", { bubbles: true }));

    await vi.waitFor(() => expect([...dialog.querySelectorAll("nav button")].map((item) => item.textContent)).toEqual(["Data and privacy"]));
  });
});

describe("the link from the CV import notice", () => {
  const CV = "Jordan Beispiel, Teamleiter, TypeScript";

  async function askToSend(root: HTMLElement, messages: Messages) {
    const dialog = await openSettings(root, "profile", messages);
    const area = dialog.querySelector<HTMLTextAreaElement>(".profile-cv textarea")!;
    area.value = CV;
    area.dispatchEvent(new Event("input", { bubbles: true }));
    const extract = () => [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === messages.setup.dialog.profile.extract)!;
    await vi.waitFor(() => expect(extract().disabled).toBe(false));
    extract().click();
    await vi.waitFor(() => expect(dialog.querySelector(".profile-import")?.getAttribute("data-stage")).toBe("confirm"));
    return dialog;
  }

  it.each([
    ["English", en],
    ["German", de],
  ])("opens the privacy page from the notice before anything is sent (%s) and keeps the import where it was", async (_name, messages) => {
    const fake = fakeAiProvider({ capabilities: TEXT_ONLY, structured: [] });
    const root = await mount(messages, () => fake.provider);
    const dialog = await askToSend(root, messages);

    const link = dialog.querySelector<HTMLButtonElement>('[data-action="privacy"]')!;
    expect(link.textContent).toBe(messages.privacyLink);
    link.click();

    await vi.waitFor(() => expect(dialog.querySelector('[data-section="privacy"]')).not.toBeNull());
    expect(dialog.querySelector(".privacy-page")).not.toBeNull();
    expect(fake.requests).toHaveLength(0);

    // Back on the profile page the notice is still waiting for the user's decision.
    [...dialog.querySelectorAll<HTMLButtonElement>("nav button")].find((item) => item.textContent === messages.setup.dialog.sections.profile)!.click();
    await vi.waitFor(() => expect(dialog.querySelector('.profile-import[data-stage="confirm"]')).not.toBeNull());
    expect(fake.requests).toHaveLength(0);
  });

  it("still opens the page when the settings search had hidden it", async () => {
    const fake = fakeAiProvider({ capabilities: TEXT_ONLY, structured: [] });
    const root = await mount(en, () => fake.provider);
    const dialog = await askToSend(root, en);
    const search = dialog.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = "uncertain";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect([...dialog.querySelectorAll("nav button")].map((item) => item.textContent)).toEqual(["Profile"]));

    dialog.querySelector<HTMLButtonElement>('[data-action="privacy"]')!.click();

    await vi.waitFor(() => expect(dialog.querySelector('[data-section="privacy"]')).not.toBeNull());
    expect(search.value).toBe("");
  });

  it("is offered only where a notice is shown", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "profile");

    expect(dialog.querySelector('[data-action="privacy"]')).toBeNull();
  });
});

describe("persistent storage on the Data and privacy page", () => {
  const ask = (manager: Parameters<typeof requestPersistentStorage>[0]) => () => requestPersistentStorage(manager);
  const persistenceOf = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>("[data-persistence]");

  it("asks once, only after the first load has finished, not on first paint", async () => {
    const persist = vi.fn(async () => true);
    const finishers: ((view: RadarView) => void)[] = [];
    const load = () => new Promise<RadarView>((resolve) => finishers.push(resolve));
    await mount(en, undefined, { requestPersistence: ask({ persist, persisted: async () => false }), load });

    expect(persist).not.toHaveBeenCalled();
    // A reload that the first one's inputs trigger may start after this point: finish every load that has started.
    await vi.waitFor(() => {
      for (const finish of finishers) finish(radarView(plugins, { jobs: [], sources: [] }));
      expect(persist).toHaveBeenCalledOnce();
    });
  });

  it("shows that the browser granted the request, in both languages", async () => {
    const manager = { persist: async () => true, persisted: async () => false };
    const english = await mount(en, undefined, { requestPersistence: ask(manager) });
    const englishDialog = await openSettings(english, "privacy");
    await vi.waitFor(() => expect(persistenceOf(englishDialog)?.textContent).toContain(en.setup.dialog.privacy.browser.persistence.granted));

    const german = await mount(de, undefined, { requestPersistence: ask(manager) });
    const germanDialog = await openSettings(german, "privacy", de);
    await vi.waitFor(() => expect(persistenceOf(germanDialog)?.textContent).toContain(de.setup.dialog.privacy.browser.persistence.granted));
  });

  it("shows a denial", async () => {
    const root = await mount(en, undefined, { requestPersistence: ask({ persist: async () => false, persisted: async () => false }) });
    const dialog = await openSettings(root, "privacy");

    await vi.waitFor(() => expect(persistenceOf(dialog)?.getAttribute("data-persistence")).toBe("denied"));
    expect(persistenceOf(dialog)?.textContent).toContain("Not granted");
  });

  it("says not available where the browser has no storage manager", async () => {
    const root = await mount(en, undefined, { requestPersistence: ask({}) });
    const dialog = await openSettings(root, "privacy");

    await vi.waitFor(() => expect(persistenceOf(dialog)?.textContent).toContain("Not available"));
    expect(root.querySelector("h1")).not.toBeNull();
  });

  it("leaves the status out where the page asks nothing", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "privacy");

    expect(persistenceOf(dialog)).toBeNull();
  });
});
