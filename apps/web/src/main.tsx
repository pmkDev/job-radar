import { fetchTransport, type RegionDefinition } from "@job-radar/core";
import { defaultPlugins, starterCompanies } from "@job-radar/sources";
import { render } from "preact";
import { App } from "./components/App.js";
import { en } from "./i18n/en.js";
import { indexedDbCacheStore } from "./indexeddb-cache-store.js";
import { localStorageMarkStore } from "./marks-store.js";
import { loadRadar } from "./radar.js";
import "./styles.css";

// The browser revalidates through its own HTTP cache (`cache: "no-cache"`), never with `If-*` headers,
// which would trigger CORS preflights. Normalized results stay in IndexedDB between visits.
const transport = fetchTransport({ revalidation: "browser-cache" });
const cache = { store: indexedDbCacheStore() };

const load = (region?: RegionDefinition) =>
  loadRadar({ plugins: defaultPlugins, companies: starterCompanies, transport, cache, ...(region ? { region } : {}) });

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
  render(<App load={load} messages={en} storage={storage} markStore={localStorageMarkStore(storage)} />, root);
}
