import type { CacheStore } from "./cache.js";
import type { SourceConfig } from "./plugin.js";

/** The distinct, non-blank credential values of the configurations. */
export function credentialValues(configs: Iterable<SourceConfig | undefined>): string[] {
  const values = new Set<string>();
  for (const config of configs) {
    for (const value of Object.values(config?.credentials ?? {})) if (value.trim() !== "") values.add(value);
  }
  return [...values];
}

/** The forms a secret takes in text: as it is, percent-encoded (a URL part) and escaped for a JSON string. */
function forms(secret: string): string[] {
  return [...new Set([secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)])].filter((form) => form !== "");
}

/** Removes every occurrence of the secrets, also as a percent-encoded URL part, from a message. Blank secrets are skipped. */
export function withoutSecrets(message: string, secrets: readonly string[]): string {
  return secrets.flatMap(forms).reduce((text, form) => text.split(form).join("***"), message);
}

/**
 * A store that never holds a secret, for sources whose credentials sit in the request URL (which the cache
 * keeps in its key and its entries). Keys and values are written with every secret replaced by a numbered token,
 * and read back with the tokens replaced by the current secrets, so that a cached follow-up request still works.
 * Without secrets the store is returned as it is.
 */
export function redactingStore(store: CacheStore, secrets: readonly string[]): CacheStore {
  const list = [...new Set(secrets.filter((secret) => secret.trim() !== ""))];
  if (list.length === 0) return store;
  // Longer secrets first, so that a secret that contains another one is replaced as a whole.
  const replacements = list
    .flatMap((secret, index) => forms(secret).map((form, kind) => ({ form, token: `{{secret:${index}:${kind}}}` })))
    .sort((a, b) => b.form.length - a.form.length);
  const restorations = replacements.map(({ form, token }) => ({ form, token }));
  const redact = (text: string) => replacements.reduce((result, { form, token }) => result.split(form).join(token), text);
  const restore = (text: string) => restorations.reduce((result, { form, token }) => result.split(token).join(form), text);
  return {
    get: async (key) => {
      const value = await store.get(redact(key));
      return value === undefined ? undefined : restore(value);
    },
    set: (key, value) => store.set(redact(key), redact(value)),
    ...(store.prune && { prune: (isExpired: (value: string) => boolean) => store.prune?.(isExpired) ?? Promise.resolve() }),
  };
}
