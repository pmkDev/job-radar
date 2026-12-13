import type { KeyValueStore } from "./view-settings.js";


/** Where the browser remembers that Ollama was set up: a flag, no key and no address. */
export const OLLAMA_SETUP_STORAGE_KEY = "job-radar.web.ai-ollama-set-up";

/** Whether the user set Ollama up in an earlier visit (a key test that worked, or the choice in the setup assistant). Never throws. */
export function loadOllamaSetUp(storage: KeyValueStore | undefined): boolean {
  try {
    return storage?.getItem(OLLAMA_SETUP_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Remembers, or forgets, that Ollama is set up; a missing or full storage only means that it is not kept. */
export function saveOllamaSetUp(storage: KeyValueStore | undefined, setUp: boolean): void {
  try {
    if (!storage) return;
    storage.setItem(OLLAMA_SETUP_STORAGE_KEY, setUp ? "1" : "0");
  } catch {
    // The set-up then counts for this visit only.
  }
}
