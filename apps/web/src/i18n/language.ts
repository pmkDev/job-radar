import type { KeyValueStore } from "../view-settings.js";
import { de } from "./de.js";
import { en, type Messages } from "./en.js";

/** The languages the UI has a dictionary for. Adding one: see "Adding a language" in the README. */
export const LANGUAGES = ["en", "de"] as const;
export type Language = (typeof LANGUAGES)[number];

/** What the user picked in the settings: a language, or "auto" to follow the browser. */
export type LanguageChoice = Language | "auto";

/** The language used when the browser prefers none of ours. */
export const DEFAULT_LANGUAGE: Language = "en";

/** Each language's name in that language, as the switch shows it. */
export const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { en: "English", de: "Deutsch" };

const DICTIONARIES: Readonly<Record<Language, Messages>> = { en, de };

export function messagesFor(language: Language): Messages {
  return DICTIONARIES[language];
}

function isLanguage(value: unknown): value is Language {
  return LANGUAGES.some((language) => language === value);
}

/** The first language of the browser's preference list (`navigator.languages`) that has a dictionary; "de-AT" counts as German. */
export function browserLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const primary = tag.split("-")[0]?.toLowerCase();
    const found = LANGUAGES.find((language) => language === primary);
    if (found) return found;
  }
  return DEFAULT_LANGUAGE;
}

/** The language of the UI: the manual choice, or the browser's preference while the choice is "auto". */
export function languageFor(choice: LanguageChoice, preferred: readonly string[]): Language {
  return choice === "auto" ? browserLanguage(preferred) : choice;
}

export const LANGUAGE_STORAGE_KEY = "job-radar.web.language";

/** The saved choice; "auto" for anything missing, unreadable or unknown. Never throws. */
export function loadLanguageChoice(storage: KeyValueStore | undefined): LanguageChoice {
  try {
    const stored = storage?.getItem(LANGUAGE_STORAGE_KEY);
    return isLanguage(stored) ? stored : "auto";
  } catch {
    return "auto";
  }
}

/** Saves the choice; a missing or failing storage only means it is not kept. */
export function saveLanguageChoice(storage: KeyValueStore | undefined, choice: LanguageChoice): void {
  try {
    storage?.setItem(LANGUAGE_STORAGE_KEY, choice);
  } catch {
    // Private mode or a full storage: the language applies to this visit only.
  }
}

/** The language switch of the settings: the current choice and what happens when the user picks another. */
export interface LanguageSwitch {
  choice: LanguageChoice;
  onChange: (choice: LanguageChoice) => void;
}

/** The choice a settings control reports, or undefined for a value that is no choice. */
export function parseLanguageChoice(value: string): LanguageChoice | undefined {
  return value === "auto" ? "auto" : LANGUAGES.find((language) => language === value);
}
