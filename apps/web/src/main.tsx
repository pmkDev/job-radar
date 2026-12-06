import { fetchTransport, findCompany, type RegionDefinition } from "@job-radar/core";
import { defaultPlugins, starterCompanies, type CompanyEntry } from "@job-radar/sources";
import { render } from "preact";
import { App } from "./components/App.js";
import { en } from "./i18n/en.js";
import { indexedDbCacheStore } from "./indexeddb-cache-store.js";
import { keyTester } from "./key-tester.js";
import { localStorageMarkStore } from "./marks-store.js";
import { loadRadar } from "./radar.js";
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

const root = document.getElementById("app");
if (root) {
  const storage = browserStorage();
  render(
    <App
      load={load}
      messages={en}
      storage={storage}
      markStore={localStorageMarkStore(storage)}
      starterCompanies={starterCompanies}
      systems={systems}
      find={find}
      plugins={defaultPlugins}
      testKey={keyTester(transport)}
      saveFile={saveFile}
    />,
    root,
  );
}
