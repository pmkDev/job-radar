import type { KeyValueStore } from "./view-settings.js";

/** The colour schemes the styles define (color-schemes.css). */
export const COLOR_SCHEMES = ["paper", "dark"] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

/** What the user picked in the settings: a scheme, or "system" to follow the operating system's light or dark setting
    (light draws paper). */
export type ColorSchemeChoice = ColorScheme | "system";

/** The choices in the order the settings list them. */
export const COLOR_SCHEME_CHOICES: readonly ColorSchemeChoice[] = ["paper", "dark", "system"];

export const COLOR_SCHEME_STORAGE_KEY = "job-radar.web.color-scheme";

/** The query that tells whether the operating system asks for dark colours. */
const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";

/** The choice a settings control reports, or undefined for a value that is no choice. "light", a scheme that was
    removed, reads as "paper", so a choice saved before keeps a light scheme. */
export function parseColorSchemeChoice(value: string | null | undefined): ColorSchemeChoice | undefined {
  if (value === "light") return "paper";
  return COLOR_SCHEME_CHOICES.find((choice) => choice === value);
}

/** The saved choice; "system" for anything missing, unreadable or unknown. Never throws. */
export function loadColorSchemeChoice(storage: KeyValueStore | undefined): ColorSchemeChoice {
  try {
    return parseColorSchemeChoice(storage?.getItem(COLOR_SCHEME_STORAGE_KEY)) ?? "system";
  } catch {
    return "system";
  }
}

/** Saves the choice; a missing or failing storage only means it is not kept. */
export function saveColorSchemeChoice(storage: KeyValueStore | undefined, choice: ColorSchemeChoice): void {
  try {
    storage?.setItem(COLOR_SCHEME_STORAGE_KEY, choice);
  } catch {
    // Private mode or a full storage: the choice applies to this visit only.
  }
}

/** The scheme to draw: the chosen one, or for "system" paper or dark as the operating system asks for light or dark. */
export function resolveColorScheme(choice: ColorSchemeChoice, systemDark: boolean): ColorScheme {
  if (choice === "system") return systemDark ? "dark" : "paper";
  return choice;
}

/** The colour scheme switch of the settings: the current choice and what happens when the user picks another. */
export interface ColorSchemeSwitch {
  choice: ColorSchemeChoice;
  onChange: (choice: ColorSchemeChoice) => void;
}

/** Whether the operating system asks for dark colours now; false where the browser cannot tell. */
export function systemPrefersDark(): boolean {
  return typeof matchMedia === "function" && matchMedia(SYSTEM_DARK_QUERY).matches;
}

/** Calls `onChange` whenever the operating system switches between light and dark; returns the way to stop. */
export function watchSystemDark(onChange: (dark: boolean) => void): () => void {
  if (typeof matchMedia !== "function") return () => {};
  const query = matchMedia(SYSTEM_DARK_QUERY);
  const listener = (event: MediaQueryListEvent) => onChange(event.matches);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

/** Draws the page in `scheme`, by the attribute the styles select on. */
export function applyColorScheme(scheme: ColorScheme): void {
  document.documentElement.dataset.scheme = scheme;
}
