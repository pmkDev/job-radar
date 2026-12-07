import { describe, expect, it } from "vitest";
import { memoryCacheStore, redactingStore, withoutSecrets } from "@job-radar/core";

describe("withoutSecrets", () => {
  it("removes a secret in every form it takes in a URL or a JSON string, and skips blank ones", () => {
    const secret = 'a b/"c"';
    const message = `raw ${secret} encoded ${encodeURIComponent(secret)} json ${JSON.stringify(secret).slice(1, -1)} keep this`;
    expect(withoutSecrets(message, [secret, "", "  "])).toBe("raw *** encoded *** json *** keep this");
  });
});

describe("redactingStore", () => {
  const SECRET = "invented secret/7";

  it("returns the store itself when there is no secret to keep out", () => {
    const store = memoryCacheStore();
    expect(redactingStore(store, [])).toBe(store);
    expect(redactingStore(store, ["  "])).toBe(store);
  });

  it("keeps the secret out of the keys and values of the store and gives it back on reading", async () => {
    const inner = memoryCacheStore();
    const seen: string[] = [];
    const spy = { ...inner, set: async (key: string, value: string) => { seen.push(key, value); await inner.set(key, value); } };
    const store = redactingStore(spy, [SECRET]);
    const key = `["url","https://x.invalid/?k=${encodeURIComponent(SECRET)}"]`;
    const value = JSON.stringify({ next: `https://x.invalid/?k=${encodeURIComponent(SECRET)}`, raw: SECRET });

    await store.set(key, value);

    expect(seen.join("")).not.toContain("invented");
    expect(await store.get(key)).toBe(value);
    expect(await inner.get(key)).toBeUndefined();
  });

  it("still prunes by value", async () => {
    const store = redactingStore(memoryCacheStore(), [SECRET]);
    await store.set("a", JSON.stringify({ old: true, s: SECRET }));
    await store.set("b", JSON.stringify({ old: false }));
    await store.prune?.((value) => (JSON.parse(value) as { old: boolean }).old);
    expect(await store.get("a")).toBeUndefined();
    expect(await store.get("b")).toBe(JSON.stringify({ old: false }));
  });

  it("is not confused by a secret that contains another one", async () => {
    const store = redactingStore(memoryCacheStore(), ["abc", "abcdef"]);
    await store.set("k", "x abcdef y abc z");
    expect(await store.get("k")).toBe("x abcdef y abc z");
  });
});
