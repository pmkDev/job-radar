import { useEffect, useState } from "preact/hooks";
import {
  applyColorScheme,
  loadColorSchemeChoice,
  resolveColorScheme,
  saveColorSchemeChoice,
  systemPrefersDark,
  watchSystemDark,
  type ColorSchemeChoice,
  type ColorSchemeSwitch,
} from "../color-scheme.js";
import type { KeyValueStore } from "../view-settings.js";

/** The user's colour scheme choice from `storage`, applied to the page; "system" follows the operating system while the page is open. */
export function useColorScheme(storage: KeyValueStore | undefined): ColorSchemeSwitch {
  const [choice, setChoice] = useState<ColorSchemeChoice>(() => loadColorSchemeChoice(storage));
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  useEffect(() => {
    // The setting may have changed between the first render and now.
    setSystemDark(systemPrefersDark());
    return watchSystemDark(setSystemDark);
  }, []);
  // Set during the render, not in an effect, so that the first paint already has the right scheme.
  applyColorScheme(resolveColorScheme(choice, systemDark));
  return {
    choice,
    onChange: (next) => {
      setChoice(next);
      saveColorSchemeChoice(storage, next);
    },
  };
}
