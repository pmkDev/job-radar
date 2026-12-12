// @vitest-environment happy-dom
import { fakeAiProvider, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type AiProvider, type ProfileStore, type ProfileVariant } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, type AiProviderFactory } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

const backend = jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH", locations: ["Berlin"], url: "https://fakeboard.invalid/b1" });
const analyst = jobRow({ id: "fakeboard:a1", title: "Data Analyst", company: "Globex Example", url: "https://fakeboard.invalid/a1" });
const view: RadarView = { rows: [backend, analyst], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 2 }] };

const POSTING_TEXT = "Must-haves\nPeople leadership: You have led a team of engineers for at least a year.\nNice-to-haves\nTypeScript: You have worked with TypeScript or Node.js.";
const texts: Record<string, string> = { "fakeboard:b1": POSTING_TEXT, "fakeboard:a1": "A different posting about spreadsheets." };

const variant = (id: string, label: string): ProfileVariant => ({ id, label, targetRole: `Role ${id}`, rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead", "skill-ts"] });
const lead = variant("lead", "Engineering lead");
const platform = variant("platform", "Platform engineering");

/** An invented profile. */
const profile = (variants: ProfileVariant[]) =>
  parseProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    profileId: "explain-tests",
    profileVersion: 1,
    master: {
      positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
      skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }],
      languages: [],
      education: [],
      certifications: [],
      contact: [{ id: "contact-mail", kind: "email", value: "someone@example.invalid" }],
    },
    variants,
  });

const statement = (requirement: string, quote: string, factId: string) => ({ requirement, quote, factId });
const verdict = (changes: object = {}) =>
  JSON.stringify({
    mustHavesMet: [statement("People leadership", "led a team of engineers for at least a year", "pos-lead")],
    mustHavesMissing: ["Customer success operations"],
    niceToHavesMet: [statement("TypeScript", "worked with TypeScript or Node.js", "skill-ts")],
    niceToHavesMissing: ["Open source"],
    impression: "A close fit. The lead role matches the profile.",
    score: 82,
    ...changes,
  });

const PLACEHOLDER = "placeholder-ai-key";

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

interface Options {
  answers?: readonly string[];
  variants?: ProfileVariant[];
  task?: object;
  withKey?: boolean;
  loadText?: ((id: string) => Promise<string>) | undefined;
  messages?: Messages;
  noProfile?: boolean;
}

async function mount(options: Options = {}) {
  const { answers = [verdict()], variants = [lead], task, withKey = true, messages = en, noProfile = false } = options;
  const loadText = "loadText" in options ? options.loadText : async (id: string) => texts[id] ?? "";
  const fake = fakeAiProvider({ structured: answers });
  const factory = vi.fn<AiProviderFactory>((): AiProvider => fake.provider);
  window.history.replaceState(null, "", "/");
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    ...(withKey ? { [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: PLACEHOLDER }) } : {}),
    ...(task ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ explanation: task }) } : {}),
  });
  const profileStore: ProfileStore = profileStoreOn(memoryDocumentStore());
  if (!noProfile) await profileStore.save(profile(variants));
  render(
    <App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} profileStore={profileStore} createAiProvider={factory} {...(loadText ? { loadText } : {})} plugins={[]} />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return { root: container, fake, factory };
}

const rowOf = (root: HTMLElement, title: string) => [...root.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector(".name")?.textContent === title)!;
const openDetail = async (root: HTMLElement, title: string) => {
  act(() => rowOf(root, title).click());
  await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
};
const explainButtons = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>("button.explain-fit")];
const waitForText = (root: HTMLElement) => vi.waitFor(() => expect(explainButtons(root)[0]?.disabled).toBe(false));

describe("explaining the fit of a posting", () => {
  it("shows all parts of the verdict with the quote and fact of every met statement, and no statement as supported", async () => {
    const { root, fake } = await mount();
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());

    const panel = root.querySelector<HTMLElement>(".explanation-result")!;
    const text = panel.textContent ?? "";
    expect(text).toContain("Score 82 of 100");
    expect(text).toContain("Must-haves that fit");
    expect(text).toContain("Must-haves that are missing");
    expect(text).toContain("Customer success operations");
    expect(text).toContain("Nice-to-haves that fit");
    expect(text).toContain("Nice-to-haves that are missing");
    expect(text).toContain("Open source");
    expect(text).toContain("A close fit. The lead role matches the profile.");
    const [first] = panel.querySelectorAll<HTMLElement>("li.statement");
    expect(first?.textContent).toContain("People leadership");
    expect(first?.querySelector("q")?.textContent).toBe("led a team of engineers for at least a year");
    expect(first?.textContent).toContain("position Team Lead, Marblefield Example AG");
    expect(panel.querySelectorAll(".flag.unsupported")).toHaveLength(0);
    expect(text.toLowerCase()).not.toContain("supported by");
    expect(panel.querySelectorAll("[data-status='supported']")).toHaveLength(0);
    expect(fake.requests).toHaveLength(1);
  });

  it("flags a statement whose quote or fact is not there as unsupported, and says why", async () => {
    const answers = [verdict({ mustHavesMet: [statement("Leadership", "has run a department of fifty", "pos-lead")], niceToHavesMet: [statement("TypeScript", "worked with TypeScript or Node.js", "skill-made-up")] })];
    const { root } = await mount({ answers });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());

    const flagged = [...root.querySelectorAll<HTMLElement>("li.statement[data-status='unsupported']")];
    expect(flagged).toHaveLength(2);
    expect(flagged[0]?.querySelector(".flag.unsupported")?.textContent).toBe("Unsupported");
    expect(flagged[0]?.textContent).toContain("The quote is not in the posting.");
    expect(flagged[1]?.textContent).toContain("The fact is not in your profile.");
  });

  it("sends the posting text and the facts of the variant to the provider and model of the explanation task, in the UI language", async () => {
    const { root, fake, factory } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.25 }, messages: de });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    expect(root.querySelector(".explanation")?.textContent).toContain("Anthropic (claude-sonnet-5-5)");
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));

    expect(factory).toHaveBeenCalledWith("anthropic", PLACEHOLDER);
    const request = fake.requests[0] as { model: string; prompt: string };
    expect(request.model).toBe("claude-sonnet-5-5");
    expect(request.prompt).toContain("German (de)");
    expect(request.prompt).toContain("People leadership: You have led a team of engineers");
    expect(request.prompt).toContain("[pos-lead] position Team Lead");
    expect(request.prompt).not.toContain("someone@example.invalid");
    await vi.waitFor(() => expect(root.querySelector(".explanation-result h3")?.textContent).toBe("Passung für Engineering lead"));
  });

  it("follows the model of the task as the user changed it", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-haiku-5-5", enabled: true, costLimitUsd: 0.25 } });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));
    expect((fake.requests[0] as { model: string }).model).toBe("claude-haiku-5-5");
  });

  it("offers one button per variant and explains for the one pressed", async () => {
    const { root, fake } = await mount({ variants: [lead, platform] });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    expect(explainButtons(root).map((button) => button.textContent)).toEqual(["Explain fit: Engineering lead", "Explain fit: Platform engineering"]);
    act(() => explainButtons(root)[1]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());

    expect(root.querySelector(".explanation-result")?.getAttribute("data-variant")).toBe("platform");
    expect((fake.requests[0] as { prompt: string }).prompt).toContain("Target role: Role platform");
  });

  it("explains why instead of failing when the task is switched off, and sends nothing", async () => {
    const { root, fake, factory } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: false, costLimitUsd: 0.25 } });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    act(() => explainButtons(root)[0]!.click());

    await vi.waitFor(() => expect(root.querySelector(".explanation .notice")?.textContent).toContain("The explanation task is switched off"));
    expect(root.querySelector(".explanation-result")).toBeNull();
    expect(root.querySelector(".explanation .problem")).toBeNull();
    expect(fake.requests).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();
  });

  it("says that the provider has no key in this visit and sends nothing", async () => {
    const { root, fake } = await mount({ withKey: false });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    act(() => explainButtons(root)[0]!.click());

    await vi.waitFor(() => expect(root.querySelector(".explanation .notice")?.textContent).toContain("Anthropic is not set up"));
    expect(fake.requests).toHaveLength(0);
  });

  it("shows a typed failure when the answer is invalid after the repair attempt", async () => {
    const { root, fake } = await mount({ answers: ['{"score": 7}', "not json"] });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    act(() => explainButtons(root)[0]!.click());

    await vi.waitFor(() => expect(root.querySelector(".explanation .problem")?.textContent).toContain("The explanation failed"));
    expect(root.querySelector(".explanation-result")).toBeNull();
    expect(fake.requests).toHaveLength(2);
  });

  it("does not run anything for the list or for opening a posting", async () => {
    const { root, fake, factory } = await mount();
    expect(root.querySelector(".explanation")).toBeNull();
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    expect(root.querySelector(".explanation-result")).toBeNull();
    expect(fake.requests).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();
  });

  it("starts one call for one posting and forgets the verdict when another posting opens", async () => {
    const { root, fake } = await mount({ answers: [verdict(), verdict()] });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());
    expect(fake.requests).toHaveLength(1);

    // The list is sorted by title, so the analyst comes before the lead.
    act(() => root.querySelector<HTMLButtonElement>(`.stepper button[aria-label='${en.detail.previous}']`)?.click());
    await vi.waitFor(() => expect(root.querySelector(".detail-title")?.textContent).toBe("Data Analyst"));
    expect(root.querySelector(".explanation-result")).toBeNull();
    expect(fake.requests).toHaveLength(1);
  });

  it("waits for the full text: the button is off until it is loaded", async () => {
    let release: (text: string) => void = () => undefined;
    const slow = () => new Promise<string>((resolve) => (release = resolve));
    const { root } = await mount({ loadText: slow });
    await openDetail(root, "Fleet Tools Lead");
    expect(explainButtons(root)[0]?.disabled).toBe(true);
    release(POSTING_TEXT);
    await waitForText(root);
  });

  it("says so in a view without full texts", async () => {
    const { root } = await mount({ loadText: undefined });
    await openDetail(root, "Fleet Tools Lead");
    expect(explainButtons(root)[0]?.disabled).toBe(true);
    expect(root.querySelector(".explanation")?.textContent).toContain("no full text");
  });

  it("asks for a role variant when the profile has none, and for a profile when there is none", async () => {
    const withoutVariants = await mount({ variants: [] });
    await openDetail(withoutVariants.root, "Fleet Tools Lead");
    expect(withoutVariants.root.querySelector(".explanation")?.textContent).toContain("Add a role variant");
    const withoutProfile = await mount({ noProfile: true });
    await openDetail(withoutProfile.root, "Fleet Tools Lead");
    await vi.waitFor(() => expect(withoutProfile.root.querySelector(".explanation")?.textContent).toContain("Save a profile"));
  });
});
