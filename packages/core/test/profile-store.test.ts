import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  changeVariant,
  memoryDocumentStore,
  parseProfileText,
  PROFILE_DOCUMENT_ID,
  profileStoreOn,
  type DocumentStore,
  type Profile,
  type ProfileStore,
} from "@job-radar/core";

const exampleText = readFileSync(fileURLToPath(new URL("../../../profile.example.json", import.meta.url)), "utf8");
const example = (): Profile => parseProfileText(exampleText);

/** A profile store on a plain in-memory implementation of the document store interface, written here without the core's help. */
function simpleStore(initial?: Record<string, unknown>): DocumentStore {
  const documents = new Map(Object.entries(initial ?? {}).map(([id, document]) => [id, JSON.stringify(document)]));
  return {
    get: async (id) => (documents.has(id) ? JSON.parse(documents.get(id) as string) : undefined),
    put: async (id, document) => void documents.set(id, JSON.stringify(document)),
    update: async (id, change) => {
      const next = change(documents.has(id) ? JSON.parse(documents.get(id) as string) : undefined);
      documents.set(id, JSON.stringify(next));
      return JSON.parse(documents.get(id) as string);
    },
    remove: async (id) => void documents.delete(id),
    ids: async () => [...documents.keys()],
  };
}

describe("a profile store on a simple in-memory document store", () => {
  it("holds nothing until a profile is saved", async () => {
    await expect(profileStoreOn(simpleStore()).load()).resolves.toBeUndefined();
  });

  it("returns the saved profile with its content unchanged", async () => {
    const store: ProfileStore = profileStoreOn(simpleStore());
    const saved = await store.save(example());

    expect(saved).toEqual({ ...example(), profileVersion: saved.profileVersion });
    await expect(store.load()).resolves.toEqual(saved);
  });

  it("raises the version on every save, also when the same profile is saved again", async () => {
    const store = profileStoreOn(simpleStore());
    const first = await store.save(example());
    const second = await store.save(first);
    const third = await store.save(first);

    expect(first.profileVersion).toBeGreaterThan(example().profileVersion);
    expect(second.profileVersion).toBeGreaterThan(first.profileVersion);
    expect(third.profileVersion).toBeGreaterThan(second.profileVersion);
    expect((await store.load())?.profileVersion).toBe(third.profileVersion);
  });

  it("never lowers the version, even for a profile older than the stored one", async () => {
    const store = profileStoreOn(simpleStore());
    const newest = await store.save(await store.save(example()));
    const saved = await store.save(example());

    expect(saved.profileVersion).toBeGreaterThan(newest.profileVersion);
  });

  it("replaces into an empty store with the profile exactly as given", async () => {
    const store = profileStoreOn(simpleStore());
    const replaced = await store.replace(example());

    expect(replaced).toEqual(example());
    await expect(store.load()).resolves.toEqual(example());
  });

  it("replaces a stored profile and raises the version above the stored one, never below the given one", async () => {
    const store = profileStoreOn(simpleStore());
    const stored = await store.save(await store.save(example()));
    const replaced = await store.replace(example());

    expect(replaced.profileVersion).toBe(stored.profileVersion + 1);
    expect((await store.replace({ ...example(), profileVersion: replaced.profileVersion + 10 })).profileVersion).toBe(replaced.profileVersion + 10);
  });

  it("replaces a damaged or newer stored profile, which a save would leave untouched", async () => {
    for (const bad of [{ ...JSON.parse(exampleText), profileVersion: "three" }, { ...JSON.parse(exampleText), schemaVersion: 99 }]) {
      const store = profileStoreOn(simpleStore({ [PROFILE_DOCUMENT_ID]: bad }));
      await expect(store.save(example())).rejects.toMatchObject({ code: "INVALID_PROFILE" });
      await expect(store.replace(example())).resolves.toEqual(example());
      await expect(store.load()).resolves.toEqual(example());
    }
  });

  it("refuses a save with another profileId and leaves the stored profile, while replace stores it", async () => {
    const store = profileStoreOn(simpleStore());
    const stored = await store.save(example());
    const other = { ...example(), profileId: "other-profile" };

    await expect(store.save(other)).rejects.toMatchObject({ code: "INVALID_PROFILE" });
    await expect(store.load()).resolves.toEqual(stored);
    await expect(store.replace(other)).resolves.toMatchObject({ profileId: "other-profile" });
  });

  it("gives overlapping saves different versions and keeps the last one", async () => {
    const store = profileStoreOn(memoryDocumentStore());
    const base = example();
    const saves = await Promise.all([store.save(base), store.save(base), store.save(base)]);
    const versions = saves.map(({ profileVersion }) => profileVersion);

    expect(new Set(versions).size).toBe(3);
    expect((await store.load())?.profileVersion).toBe(Math.max(...versions));
  });

  it("keeps a variant change made with changeVariant", async () => {
    const store = profileStoreOn(simpleStore());
    const profile = await store.save(example());
    const variant = { ...profile.variants[0]!, targetRole: "Head of Platform" };
    await store.save(changeVariant(profile, variant));

    expect((await store.load())?.variants[0]?.targetRole).toBe("Head of Platform");
  });

  it("does not change the profile it is given", async () => {
    const given = example();
    await profileStoreOn(simpleStore()).save(given);

    expect(given).toEqual(example());
  });
});

describe("a stored profile that cannot be read", () => {
  async function stored(documents: DocumentStore) {
    return JSON.stringify(await documents.get(PROFILE_DOCUMENT_ID));
  }

  it.each([
    ["a value that is no profile", { hello: "world" }],
    ["a text", "not a profile"],
    ["a profile with a damaged fact", { ...JSON.parse(exampleText), master: { ...JSON.parse(exampleText).master, skills: [{ id: "x" }] } }],
  ])("is reported for %s and left as it is", async (_name, value) => {
    const documents = simpleStore({ [PROFILE_DOCUMENT_ID]: value });
    const before = await stored(documents);
    const store = profileStoreOn(documents);

    await expect(store.load()).rejects.toMatchObject({ code: "INVALID_PROFILE" });
    await expect(store.save(example())).rejects.toMatchObject({ code: "INVALID_PROFILE" });
    expect(await stored(documents)).toBe(before);
  });

  it("is reported with the newer schema version for a profile from a newer version, and left as it is", async () => {
    const documents = simpleStore({ [PROFILE_DOCUMENT_ID]: { ...JSON.parse(exampleText), schemaVersion: 2, futureField: true } });
    const before = await stored(documents);
    const store = profileStoreOn(documents);

    await expect(store.load()).rejects.toMatchObject({ code: "INVALID_PROFILE", message: expect.stringContaining("schema version 2") });
    await expect(store.save(example())).rejects.toMatchObject({ code: "INVALID_PROFILE" });
    expect(await stored(documents)).toBe(before);
  });
});

describe("memoryDocumentStore", () => {
  it("holds copies: changing a document after it was stored or read does not change the store", async () => {
    const documents = memoryDocumentStore();
    const document = { list: ["a"] };
    await documents.put("one", document);
    document.list.push("b");
    const read = (await documents.get("one")) as { list: string[] };
    read.list.push("c");

    await expect(documents.get("one")).resolves.toEqual({ list: ["a"] });
  });

  it("lists ids, returns undefined for an unknown id and removes", async () => {
    const documents = memoryDocumentStore();
    await documents.put("one", 1);
    await documents.put("two", 2);
    await documents.put("a-first", 0);
    await documents.remove("one");
    await documents.remove("never-stored");

    await expect(documents.ids()).resolves.toEqual(["a-first", "two"]);
    await expect(documents.get("one")).resolves.toBeUndefined();
  });

  it("works as the base of the profile store", async () => {
    const store = profileStoreOn(memoryDocumentStore());
    const saved = await store.save(example());

    await expect(store.load()).resolves.toEqual(saved);
  });
});
