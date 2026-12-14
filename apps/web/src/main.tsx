import { defaultPlugins, starterCompanies } from "@job-radar/sources";
import { render } from "preact";
import { isThisMachine } from "@job-radar/core";
import { RuntimeApp } from "./components/RuntimeApp.js";
import { applyColorScheme, loadColorSchemeChoice, resolveColorScheme, systemPrefersDark } from "./color-scheme.js";
import { indexedDbCacheStore } from "./indexeddb-cache-store.js";
import { pageBrowserModel } from "./browser-model-runtime.js";
import { indexedDbApplicationAnswerStore, indexedDbApplicationStore, indexedDbCvVersionStore, indexedDbExplanationStore, indexedDbLabelStore, indexedDbOpenPositionStore, indexedDbProfileStore, indexedDbRerankCache, indexedDbResearchStore, indexedDbShortlistStore, indexedDbTelemetryStore, indexedDbVectorStore } from "./indexeddb-profile-store.js";
import { requestPersistentStorage } from "./persistent-storage.js";
import { claudeRuntimeOf } from "./runtime.js";
import { registerServiceWorker } from "./service-worker-registration.js";
import { createAppUpdate, type UpdateRegistration } from "./service-worker-update.js";
import "./styles.css";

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

/**
 * Whether the page is the local web app: served from this machine and without a Content Security Policy (the
 * development server sets none), where a freely chosen AI endpoint can be reached. A built page carries a static
 * policy that admits only the fixed endpoints, wherever it is served from.
 */
function isLocalPage(): boolean {
  const { hostname } = window.location;
  return isThisMachine(hostname) && document.querySelector('meta[http-equiv="Content-Security-Policy" i]') === null;
}

/** The languages the browser prefers, most preferred first. */
function browserLanguages(): readonly string[] {
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language];
}

// A new version of the installed app waits until the user reloads; then the page reloads once.
const appUpdate = createAppUpdate(() => window.location.reload());

const root = document.getElementById("app");
if (root) {
  // Before the first paint, so that the page does not flash light for a user of the dark scheme.
  applyColorScheme(resolveColorScheme(loadColorSchemeChoice(browserStorage()), systemPrefersDark()));
  render(
    <RuntimeApp
      // Inside a claude.ai artifact the platform defines `window.claude`; elsewhere it is absent.
      claude={claudeRuntimeOf("claude" in window ? window.claude : undefined)}
      storage={browserStorage()}
      plugins={defaultPlugins}
      starterCompanies={starterCompanies}
      // Normalized results stay in IndexedDB between visits, in the artifact as in any browser.
      cacheStore={indexedDbCacheStore()}
      languages={browserLanguages()}
      saveFile={saveFile}
      // Set at build time; unset, sources without CORS stay unavailable in the browser.
      proxyUrl={import.meta.env.VITE_JOB_RADAR_PROXY_URL}
      customEndpoints={isLocalPage()}
      // The profile stays in IndexedDB, apart from the cache: clearing the cache never touches it.
      profileStore={indexedDbProfileStore()}
      // The ratings stay in the same database as the profile.
      labelStore={indexedDbLabelStore()}
      // The open positions per company board stay there too, and go into the backup.
      openPositionStore={indexedDbOpenPositionStore()}
      // Applications (a frozen posting each) stay there as well and go into the backup; the artifact ignores them.
      applicationStore={indexedDbApplicationStore()}
      // Saved CV versions stay there as well, are linked to the application and go into the backup; the artifact ignores them.
      cvVersionStore={indexedDbCvVersionStore()}
      // Finished fit explanations stay there as well, so that a posting is shown again without a call, and go into the backup.
      answerStore={indexedDbApplicationAnswerStore()}
      explanationStore={indexedDbExplanationStore()}
      // Finished employer research stays there too, so that every posting of a company shows it for 30 days without a call, and goes into the backup.
      researchStore={indexedDbResearchStore()}
      // One record per AI call (no prompt, no answer) stays there too and goes into the backup; nothing is sent anywhere.
      telemetryStore={indexedDbTelemetryStore()}
      // The last shortlist of each role variant, with the vectors and the reranking results that make a later run compute only what is new or changed, stay in this browser too; no backup carries them.
      shortlistStore={indexedDbShortlistStore()}
      vectorStore={indexedDbVectorStore()}
      rerankCache={indexedDbRerankCache()}
      // Asks the browser not to delete the profile and the other local data when space runs low.
      requestPersistence={() => requestPersistentStorage()}
      appUpdate={appUpdate}
      // The weights of the embedding model are downloaded only when the user starts it; the runtime loads then too.
      browserModel={pageBrowserModel()}
    />,
    root,
  );
}

// The installed web app starts offline from a service worker; the development server and the claude.ai artifact have none.
void registerServiceWorker({ production: import.meta.env.PROD, claude: "claude" in window ? window.claude : undefined, serviceWorker: "serviceWorker" in navigator ? navigator.serviceWorker : undefined, onRegistered: (registration) => appUpdate.watch(registration as UpdateRegistration, navigator.serviceWorker) });
