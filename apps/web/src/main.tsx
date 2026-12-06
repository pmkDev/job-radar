import { fetchTransport } from "@job-radar/core";
import { defaultPlugins, starterCompanies } from "@job-radar/sources";
import { render } from "preact";
import { App } from "./components/App.js";
import { en } from "./i18n/en.js";
import { indexedDbCacheStore } from "./indexeddb-cache-store.js";
import { loadRadar } from "./radar.js";
import "./styles.css";

// The browser revalidates through its own HTTP cache (`cache: "no-cache"`), never with `If-*` headers,
// which would trigger CORS preflights. Normalized results stay in IndexedDB between visits.
const transport = fetchTransport({ revalidation: "browser-cache" });
const cache = { store: indexedDbCacheStore() };

const load = () => loadRadar({ plugins: defaultPlugins, companies: starterCompanies, transport, cache });

const root = document.getElementById("app");
if (root) render(<App load={load} messages={en} />, root);
