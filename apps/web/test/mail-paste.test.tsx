// @vitest-environment happy-dom
import { applicationStoreOn, memoryDocumentStore } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

const view: RadarView = { rows: [jobRow({ id: "fakeboard:b1", title: "Backend Engineer" })], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 1 }] };

/** An invented mail: placeholder people, a reserved example domain and numbers that belong to no one. */
const MAIL = `Hello Jordan,

thank you for your application of 2026-12-01 (ref. 2026-0042). We would like to invite you to an interview.
Call me on +49 30 1234567 or write to erika.example@example.com.

Best regards
Erika Example
Example GmbH
Musterstraße 12, 10115 Berlin`;

let container: HTMLElement | undefined;
const fetched = vi.fn();
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
  fetched.mockReset();
  vi.unstubAllGlobals();
});

async function openLog(messages = en): Promise<HTMLElement> {
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("fetch", fetched);
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, markView: "all", filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
  render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} applicationStore={applicationStoreOn(memoryDocumentStore())} now={() => Date.UTC(2026, 11, 20, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  await act(() => container?.querySelector<HTMLButtonElement>('button[data-nav="applications"]')?.click());
  await vi.waitFor(() => expect(container?.querySelector(".application-log")).not.toBeNull());
  return container;
}

const dialog = (root: HTMLElement) => root.querySelector<HTMLElement>('[role="dialog"]');
const field = (root: HTMLElement) => root.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
const button = (root: HTMLElement, name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent?.trim() === name);
const type = (target: HTMLTextAreaElement | null | undefined, value: string) =>
  act(() => {
    if (!target) throw new Error("No such field");
    target.value = value;
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });

async function paste(root: HTMLElement, mail: string, messages = en): Promise<void> {
  await act(() => button(root, messages.mailPaste.open)?.click());
  type(field(root), mail);
  await act(() => button(root, messages.mailPaste.redact)?.click());
}

describe("the paste-a-mail dialog", () => {
  it("is closed until the button is pressed and asks for the text first", async () => {
    const root = await openLog();
    expect(dialog(root)).toBeNull();
    await act(() => button(root, "Paste a mail")?.click());
    expect(dialog(root)?.getAttribute("aria-labelledby")).toBeTruthy();
    expect(button(root, "Redact and show preview")?.disabled).toBe(true);
    type(field(root), "   ");
    expect(button(root, "Redact and show preview")?.disabled).toBe(true);
  });

  it("shows the mail after redaction with a best-effort note and what was removed", async () => {
    const root = await openLog();
    await paste(root, MAIL);
    const shown = field(root)?.value ?? "";
    for (const leftover of ["example.com", "1234567", "Erika", "Example GmbH", "Musterstraße", "10115"]) expect(shown).not.toContain(leftover);
    expect(shown).toContain("We would like to invite you to an interview.");
    expect(shown).toContain("2026-12-01 (ref. 2026-0042)");
    const dialogText = dialog(root)?.textContent ?? "";
    expect(dialogText).toContain("Redaction is best effort");
    expect(dialogText).toContain("Check the text below");
    expect(dialogText).toContain("Removed: 1 email address, 1 phone number, signature.");
    expect(dialogText).toContain("Nothing is stored in this step, and nothing is sent until you press the button below.");
  });

  it("lets the user edit the shown text, and keeps the edit until the dialog closes", async () => {
    const root = await openLog();
    await paste(root, MAIL);
    type(field(root), "Edited by hand");
    expect(field(root)?.value).toBe("Edited by hand");
    await act(() => button(root, "Close")?.click());
    expect(dialog(root)).toBeNull();
    await act(() => button(root, "Paste a mail")?.click());
    expect(field(root)?.value).toBe("");
  });

  it("goes back to the pasted text", async () => {
    const root = await openLog();
    await paste(root, MAIL);
    await act(() => button(root, "Back to the pasted text")?.click());
    expect(field(root)?.value).toBe(MAIL);
  });

  it("says when nothing was found to remove", async () => {
    const root = await openLog();
    await paste(root, "Hello, we received your application on 2026-12-01.");
    expect(dialog(root)?.textContent).toContain("Nothing was removed");
  });

  it("sends nothing anywhere and stores no application", async () => {
    const root = await openLog();
    await paste(root, MAIL);
    expect(fetched).not.toHaveBeenCalled();
    await act(() => button(root, "Close")?.click());
    expect(root.querySelector("tr[data-application]")).toBeNull();
  });

  it("closes on Escape", async () => {
    const root = await openLog();
    await act(() => button(root, "Paste a mail")?.click());
    await act(() => void field(root)?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(dialog(root)).toBeNull();
  });

  it("speaks German when the page does", async () => {
    const root = await openLog(de);
    await paste(root, "Hallo Jordan,\n\nbitte rufen Sie mich unter 030 1234567 an.\n\nMit freundlichen Grüßen\nErika Example\nExample GmbH", de);
    expect(field(root)?.value).toBe("Hallo Jordan,\n\nbitte rufen Sie mich unter [phone] an.\n\nMit freundlichen Grüßen\n[signature removed]");
    expect(dialog(root)?.textContent).toContain("Das Schwärzen ist ein bestmöglicher Versuch");
    expect(dialog(root)?.textContent).toContain("Entfernt: 1 Telefonnummer, Signatur.");
  });
});
