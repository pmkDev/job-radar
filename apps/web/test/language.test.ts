import { describe, expect, it } from "vitest";
import { browserLanguage, languageFor, LANGUAGE_STORAGE_KEY, loadLanguageChoice, messagesFor, parseLanguageChoice, saveLanguageChoice } from "../src/i18n/language.js";
import { memoryStorage } from "./support/memory-storage.js";

describe("browserLanguage", () => {
  it.each([
    [["en-US"], "en"],
    [["de"], "de"],
    [["de-AT", "en"], "de"],
    [["DE-ch"], "de"],
    // The first preference we have a dictionary for wins, not the first preference.
    [["fr-FR", "de-DE", "en"], "de"],
    [["fr", "es"], "en"],
    [[], "en"],
  ])("picks the language of %j: %s", (preferred, expected) => {
    expect(browserLanguage(preferred)).toBe(expected);
  });
});

describe("languageFor", () => {
  it("follows the browser while the choice is automatic", () => {
    expect(languageFor("auto", ["de-DE"])).toBe("de");
    expect(languageFor("auto", ["en-GB"])).toBe("en");
  });

  it("lets a manual choice override the browser", () => {
    expect(languageFor("en", ["de-DE"])).toBe("en");
    expect(languageFor("de", ["en-US"])).toBe("de");
  });
});

describe("language choice storage", () => {
  it("is automatic until the user chooses", () => {
    expect(loadLanguageChoice(memoryStorage())).toBe("auto");
    expect(loadLanguageChoice(undefined)).toBe("auto");
  });

  it("keeps a choice between visits", () => {
    const storage = memoryStorage();
    saveLanguageChoice(storage, "de");
    expect(loadLanguageChoice(storage)).toBe("de");
    saveLanguageChoice(storage, "auto");
    expect(loadLanguageChoice(storage)).toBe("auto");
  });

  it("ignores a stored language it has no dictionary for", () => {
    expect(loadLanguageChoice(memoryStorage({ [LANGUAGE_STORAGE_KEY]: "fr" }))).toBe("auto");
  });

  it("works when the storage fails", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(loadLanguageChoice(broken)).toBe("auto");
    expect(() => saveLanguageChoice(broken, "de")).not.toThrow();
  });
});

describe("parseLanguageChoice", () => {
  it("accepts the languages and auto only", () => {
    expect([parseLanguageChoice("auto"), parseLanguageChoice("de"), parseLanguageChoice("en"), parseLanguageChoice("fr"), parseLanguageChoice("")]).toEqual(["auto", "de", "en", undefined, undefined]);
  });
});

describe("messagesFor", () => {
  it("gives the dictionary of each language", () => {
    expect(messagesFor("en").locale).toBe("en");
    expect(messagesFor("de").locale).toBe("de");
  });
});
