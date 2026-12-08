import { expect, vi } from "vitest";
import { en, type Messages } from "../../src/i18n/en.js";
import type { SettingsSection } from "../../src/components/SettingsDialog.js";

/** A button of the sidebar, found by its visible label. */
function sidebarButton(root: HTMLElement, label: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>(".sidebar button")].find((candidate) => candidate.querySelector(".label")?.textContent === label);
  if (!found) throw new Error(`No sidebar button ${label}`);
  return found;
}

/**
 * Opens the settings dialog as the user does ("Companies" in the sidebar for the company list, "Settings" for the rest),
 * goes to `section` and returns the dialog once the section is shown.
 */
export async function openSettings(root: HTMLElement, section: SettingsSection = "appearance", messages: Messages = en): Promise<HTMLElement> {
  sidebarButton(root, section === "companies" ? messages.companies.open : messages.setup.settingsOpen).click();
  await vi.waitFor(() => expect(root.querySelector(".settings-dialog")).not.toBeNull());
  const dialog = root.querySelector<HTMLElement>(".settings-dialog")!;
  const initial = section === "companies" ? "companies" : "appearance";
  if (section !== initial) {
    const item = [...dialog.querySelectorAll<HTMLButtonElement>("nav button")].find((candidate) => candidate.textContent === messages.setup.dialog.sections[section]);
    if (!item) throw new Error(`No section ${section}`);
    item.click();
  }
  await vi.waitFor(() => expect(dialog.querySelector(`[data-section="${section}"]`)).not.toBeNull());
  return dialog;
}

/** Presses Esc, as a keyboard user closes the dialog. */
export function pressEscape(): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}
