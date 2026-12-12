/** The part of the browser's `navigator.storage` that persistence needs. */
export type StorageManagerLike = Partial<Pick<StorageManager, "persist" | "persisted">>;

/**
 * Whether the browser keeps the site's data until the user clears it: `granted`, `denied` (it may delete the data when
 * space runs low) or `unsupported` (the browser cannot be asked, or the request failed).
 */
export type PersistentStorage = "granted" | "denied" | "unsupported";

/** The browser's storage manager; undefined where it has none (an old browser, a page without a secure context). */
export function browserStorageManager(): StorageManagerLike | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.storage;
}

/**
 * Asks the browser to keep the site's data. Data that is already persistent is not asked about again. Never throws and
 * never waits for the user: the app works whatever the answer.
 */
export async function requestPersistentStorage(manager: StorageManagerLike | undefined = browserStorageManager()): Promise<PersistentStorage> {
  const { persist, persisted } = manager ?? {};
  if (!persist || !manager) return "unsupported";
  try {
    if (persisted && (await persisted.call(manager))) return "granted";
    return (await persist.call(manager)) ? "granted" : "denied";
  } catch {
    return "unsupported";
  }
}
