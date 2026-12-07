import { fetchTransport, findCompany, type RegionDefinition } from "@job-radar/core";
import { defaultPlugins, starterCompanies, type CompanyEntry } from "@job-radar/sources";
import { render } from "preact";
import { useState } from "preact/hooks";
import { App } from "./components/App.js";
import { languageFor, loadLanguageChoice, messagesFor, saveLanguageChoice, type LanguageChoice } from "./i18n/language.js";
import { indexedDbCacheStore } from "./indexeddb-cache-store.js";
import { keyTester } from "./key-tester.js";
import { localStorageMarkStore, type MarkStore } from "./marks-store.js";
import { loadRadar } from "./radar.js";
import { sourceCredits } from "./source-credits.js";
import { radarOptionsOf, type RunSettings } from "./radar-settings.js";
import "./styles.css";

// The browser revalidates through its own HTTP cache (`cache: "no-cache"`), never with `If-*` headers,
// which would trigger CORS preflights. Normalized results stay in IndexedDB between visits.
const transport = fetchTransport({ revalidation: "browser-cache" });
const store = indexedDbCacheStore();

const load = (region: RegionDefinition | undefined, companies: readonly CompanyEntry[], run?: RunSettings) =>
  loadRadar({
    plugins: defaultPlugins,
    companies,
    transport,
    cache: { store, ...(run ? { freshnessMs: run.freshnessMs } : {}) },
    ...(region ? { region } : {}),
    ...(run ? radarOptionsOf(defaultPlugins, run) : {}),
  });

// A company search asks every board system a browser can call.
const find = (query: string) => findCompany(query, { plugins: defaultPlugins.filter(({ cors }) => cors !== false), transport });
const testKey = keyTester(transport);
const systems = new Map(defaultPlugins.map(({ id, label }) => [id, label]));

/** Offers a text as a download. */
function saveFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // The download starts after the click returns; the address stays valid for a while.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The browser's storage; undefined where it is blocked, so that the radar still works. */
function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** The languages the browser prefers, most preferred first. */
function browserLanguages(): readonly string[] {
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language];
}

/** The app in the language the user chose in the settings, or else the one the browser prefers. */
function LanguageApp({ storage, markStore }: { storage: Storage | undefined; markStore: MarkStore }) {
  const [choice, setChoice] = useState<LanguageChoice>(() => loadLanguageChoice(storage));
  const language = languageFor(choice, browserLanguages());
  const messages = messagesFor(language);
  // Set during the render, not in an effect, so that the first paint already has the right `lang`; setting it twice is harmless.
  document.documentElement.lang = messages.locale;
  return (
    <App
      load={load}
      messages={messages}
      language={{
        choice,
        onChange: (next) => {
          setChoice(next);
          saveLanguageChoice(storage, next);
        },
      }}
      storage={storage}
      markStore={markStore}
      starterCompanies={starterCompanies}
      systems={systems}
      find={find}
      plugins={defaultPlugins}
      testKey={testKey}
      saveFile={saveFile}
      credits={sourceCredits(defaultPlugins)}
    />
  );
}

const root = document.getElementById("app");
if (root) {
  const storage = browserStorage();
  render(<LanguageApp storage={storage} markStore={localStorageMarkStore(storage)} />, root);
}
