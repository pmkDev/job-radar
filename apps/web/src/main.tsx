import { defaultPlugins, starterCompanies } from "@job-radar/sources";
import { render } from "preact";
import { RuntimeApp } from "./components/RuntimeApp.js";
import { indexedDbCacheStore } from "./indexeddb-cache-store.js";
import { claudeRuntimeOf } from "./runtime.js";
import "./styles.css";
// PROTOTYPE (throwaway): themes, layouts and the switcher bar, dev builds only.
import "./prototype/themes.css";
import "./prototype/prototype.css";
import { PrototypeSwitcher } from "./prototype/Switcher.js";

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

const root = document.getElementById("app");
if (root) {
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
    />,
    root,
  );
}

if (import.meta.env.DEV) {
  const bar = document.createElement("div");
  document.body.append(bar);
  render(<PrototypeSwitcher />, bar);
}
