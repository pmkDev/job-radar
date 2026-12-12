// @vitest-environment happy-dom
import { applicationStoreOn, memoryDocumentStore, type DemotionPattern } from "@job-radar/core";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { DEMOTION_PATTERNS_STORAGE_KEY, loadDemotionPatterns } from "../src/demotion-pattern-store.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];
const entry = (change: Partial<DemotionPattern> = {}): DemotionPattern => ({ id: "founder-mindset", label: "Founder mindset", patterns: ["founder mindset"], weight: 8, enabled: true, ...change });

let container: HTMLElement | undefined;

async function mount(stored: Record<string, string> = {}, messages: Messages = en, withLog = true) {
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }), ...stored });
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={messages}
      storage={storage}
      markStore={memoryMarkStore()}
      plugins={plugins}
      {...(withLog ? { applicationStore: applicationStoreOn(memoryDocumentStore()) } : {})}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return { root: container, storage };
}

const patternsOf = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-section="patterns"]')!;
const type = (input: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const field = (root: HTMLElement, name: string) => root.querySelector<HTMLInputElement & HTMLTextAreaElement>(`[data-field="${name}"]`)!;
/** Clicks a button and lets the page render. */
async function press(root: HTMLElement, selector: string) {
  const button = root.querySelector<HTMLButtonElement>(selector);
  if (!button) throw new Error(`No ${selector}`);
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
}
/** Types into a field and lets the page render. */
async function enter(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  type(input, value);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

describe("the demotion pattern editor", () => {
  it("is a section only where there is an application log", async () => {
    const { root } = await mount({}, en, false);
    await openSettings(root, "sources");
    const names = [...root.querySelectorAll(".settings-dialog nav button")].map((item) => item.textContent);
    expect(names).not.toContain("Demotion patterns");
  });

  it("adds a pattern, stores it and shows it in the list", async () => {
    const { root, storage } = await mount();
    await openSettings(root, "patterns");
    expect(patternsOf(root).textContent).toContain("No demotion pattern yet.");

    await press(root, '[data-action="add-pattern"]');
    await enter(field(root, "label"), "People management");
    await enter(field(root, "patterns"), "people management\ndisciplinary responsibility");
    await enter(field(root, "weight"), "12");
    await press(root, '[data-action="save-pattern"]');

    await vi.waitFor(() => expect(patternsOf(root).querySelector('[data-pattern="people-management"]')).not.toBeNull());
    expect(loadDemotionPatterns(storage).list).toEqual([{ id: "people-management", label: "People management", patterns: ["people management", "disciplinary responsibility"], weight: 12, enabled: true }]);
    expect(patternsOf(root).querySelector('[data-pattern="people-management"]')?.textContent).toContain("Weight 12 percent");
    expect(root.querySelector("[data-pattern-form]")).toBeNull();
  });

  it.each([
    ["an empty pattern", "", /Enter at least one pattern/],
    ["a pattern that is no regular expression", "(oops", /Not a valid regular expression/],
    ["a pattern that is too broad", ".*", /"\.\*" is too broad/],
    ["a pattern that is too short", "ab", /"ab" is too short/],
  ])("refuses %s with the reason and stores nothing", async (_name, typed, reason) => {
    const { root, storage } = await mount();
    await openSettings(root, "patterns");
    await press(root, '[data-action="add-pattern"]');
    await enter(field(root, "label"), "Something");
    await enter(field(root, "patterns"), typed);
    await press(root, '[data-action="save-pattern"]');

    await vi.waitFor(() => expect(root.querySelector('[data-pattern-form] [role="alert"]')?.textContent).toMatch(reason));
    expect(storage.values.has(DEMOTION_PATTERNS_STORAGE_KEY)).toBe(false);
    expect(root.querySelector("[data-pattern-form]")).not.toBeNull();
  });

  it("refuses a weight out of range", async () => {
    const { root } = await mount();
    await openSettings(root, "patterns");
    await press(root, '[data-action="add-pattern"]');
    await enter(field(root, "label"), "Something");
    await enter(field(root, "patterns"), "something odd");
    await enter(field(root, "weight"), "99");
    await press(root, '[data-action="save-pattern"]');
    await vi.waitFor(() => expect(root.querySelector('[data-pattern-form] [role="alert"]')?.textContent).toBe("The weight must be a whole number from 1 to 30."));
  });

  it("switches an entry off and on, and keeps it in the list", async () => {
    const { root, storage } = await mount({ [DEMOTION_PATTERNS_STORAGE_KEY]: JSON.stringify([entry()]) });
    await openSettings(root, "patterns");
    const toggle = () => patternsOf(root).querySelector<HTMLInputElement>('input[type="checkbox"][aria-label="Use Founder mindset"]')!;
    expect(toggle().checked).toBe(true);

    toggle().click();
    await vi.waitFor(() => expect(loadDemotionPatterns(storage).list).toEqual([entry({ enabled: false })]));
    expect(toggle().checked).toBe(false);
    expect(patternsOf(root).querySelector('[data-pattern="founder-mindset"]')?.textContent).toContain("(off)");

    toggle().click();
    await vi.waitFor(() => expect(loadDemotionPatterns(storage).list).toEqual([entry()]));
  });

  it("edits an entry and keeps its id", async () => {
    const { root, storage } = await mount({ [DEMOTION_PATTERNS_STORAGE_KEY]: JSON.stringify([entry({ enabled: false })]) });
    await openSettings(root, "patterns");
    await press(root, 'button[aria-label="Edit Founder mindset"]');
    expect(field(root, "label").value).toBe("Founder mindset");
    await enter(field(root, "label"), "Founder expectation");
    await enter(field(root, "patterns"), "founder mindset\nentrepreneurial spirit");
    await press(root, '[data-action="save-pattern"]');

    await vi.waitFor(() => expect(loadDemotionPatterns(storage).list).toEqual([entry({ label: "Founder expectation", patterns: ["founder mindset", "entrepreneurial spirit"], enabled: false })]));
  });

  it("removes an entry only after a confirmation", async () => {
    const { root, storage } = await mount({ [DEMOTION_PATTERNS_STORAGE_KEY]: JSON.stringify([entry(), entry({ id: "head-titles", label: "Head-of titles", patterns: ["head of"] })]) });
    await openSettings(root, "patterns");
    await press(root, 'button[aria-label="Delete Founder mindset"]');
    await press(root, '[data-confirm="remove"] .plain');
    expect(loadDemotionPatterns(storage).list).toHaveLength(2);

    await press(root, 'button[aria-label="Delete Founder mindset"]');
    await press(root, '[data-confirm="remove"] button:not(.plain)');
    await vi.waitFor(() => expect(loadDemotionPatterns(storage).list?.map(({ id }) => id)).toEqual(["head-titles"]));
    expect(patternsOf(root).querySelector('[data-pattern="founder-mindset"]')).toBeNull();
  });

  it("keeps the list after a reload", async () => {
    const first = await mount();
    await openSettings(first.root, "patterns");
    await press(first.root, '[data-action="add-pattern"]');
    await enter(field(first.root, "label"), "Founder mindset");
    await enter(field(first.root, "patterns"), "founder mindset");
    await press(first.root, '[data-action="save-pattern"]');
    await vi.waitFor(() => expect(loadDemotionPatterns(first.storage).list).toHaveLength(1));

    const second = await mount(Object.fromEntries(first.storage.values));
    await openSettings(second.root, "patterns");
    expect(patternsOf(second.root).querySelector('[data-pattern="founder-mindset"]')).not.toBeNull();
  });

  it("leaves a stored list that cannot be read untouched and offers no change", async () => {
    const broken = JSON.stringify([{ ...entry(), patterns: [".*"] }]);
    const { root, storage } = await mount({ [DEMOTION_PATTERNS_STORAGE_KEY]: broken });
    await openSettings(root, "patterns");
    expect(patternsOf(root).querySelector('[role="alert"]')?.textContent).toMatch(/too broad/);
    expect(patternsOf(root).querySelector('[data-action="add-pattern"]')).toBeNull();
    expect(storage.values.get(DEMOTION_PATTERNS_STORAGE_KEY)).toBe(broken);
  });

  it("is found by search and worded in German", async () => {
    const { root } = await mount({}, de);
    await openSettings(root, "patterns", de);
    expect(patternsOf(root).textContent).toContain("Noch kein Abwertungsmuster.");
    expect(patternsOf(root).querySelector("h3")?.textContent).toBe("Abwertungsmuster");
  });
});

describe("the test box of the editor", () => {
  const sampleOf = (root: HTMLElement) => field(root, "sample");
  const markedText = (root: HTMLElement) => [...root.querySelectorAll("[data-test-text] mark")].map((mark) => mark.textContent);

  it("highlights matches of the patterns in the sample text, ignoring case", async () => {
    const { root } = await mount();
    await openSettings(root, "patterns");
    await press(root, '[data-action="add-pattern"]');
    expect(root.querySelector("[data-test-result]")?.textContent).toBe("Enter a valid pattern to see its matches.");

    await enter(field(root, "patterns"), "people management\nfounder mindset");

    await vi.waitFor(() => expect(markedText(root)).toEqual(["people management", "founder mindset"]));
    expect(root.querySelector("[data-test-result]")?.textContent).toBe("2 matches.");
    expect(root.querySelector("[data-test-text]")?.textContent).toBe(sampleOf(root).value);
  });

  it("follows the text pasted into the box, and says when nothing matches", async () => {
    const { root } = await mount();
    await openSettings(root, "patterns");
    await press(root, '[data-action="add-pattern"]');
    await enter(field(root, "patterns"), "Head of [a-z]+");
    await vi.waitFor(() => expect(markedText(root)).toEqual(["Head of Engineering"]));

    await enter(sampleOf(root), "Senior Staff Engineer, no management");
    await vi.waitFor(() => expect(root.querySelector("[data-test-result]")?.textContent).toBe("No match in this text."));
    expect(markedText(root)).toEqual([]);

    await press(root, '[data-action="use-sample"]');
    await vi.waitFor(() => expect(markedText(root)).toEqual(["Head of Engineering"]));
  });

  it("ignores a line that is not a usable pattern while it is typed", async () => {
    const { root } = await mount();
    await openSettings(root, "patterns");
    await press(root, '[data-action="add-pattern"]');
    await enter(field(root, "patterns"), "(oops\n.*\nfounder mindset");
    await vi.waitFor(() => expect(markedText(root)).toEqual(["founder mindset"]));
  });

  it("changes nothing in the storage", async () => {
    const { root, storage } = await mount();
    await openSettings(root, "patterns");
    await press(root, '[data-action="add-pattern"]');
    await enter(field(root, "patterns"), "people management");
    await vi.waitFor(() => expect(markedText(root)).toEqual(["people management"]));
    expect(storage.values.has(DEMOTION_PATTERNS_STORAGE_KEY)).toBe(false);
  });
});
