// @vitest-environment happy-dom
import { EXPLANATION_PROMPT_VERSION, explanationStoreOn, fakeAiProvider, labelStoreOn, memoryTelemetryStore, qualityByTaskAndProvider, telemetrySinkOn, MAX_EXPLANATION_POSTING_CHARS, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type AiProvider, type ExplanationStore, type LabelStore, type ProfileStore, type ProfileVariant, type TelemetryStore } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS, withTelemetry, type AiProviderFactory } from "../src/ai-keys.js";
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
import { snapshotOf } from "../src/ratings.js";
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
  /** Set up Ollama as well (a local model, no price). */
  withOllama?: boolean;
  loadText?: ((id: string) => Promise<string>) | undefined;
  messages?: Messages;
  noProfile?: boolean;
  /** Kept between mounts to reopen the page with what an earlier visit stored. */
  profileStore?: ProfileStore;
  explanationStore?: ExplanationStore;
  /** Where the page is mounted without a store: every press asks the provider. */
  withoutStore?: boolean;
  /** Where ratings are kept; without it the page cannot rate. */
  labelStore?: LabelStore;
  /** Scripted embedding results and the embedding task that uses them (Ollama, so that its key is set up too). */
  embeddings?: readonly { vectors: number[][] }[];
  /** A setting of the judge task, to show that a switched-on judge is still not asked while it is not calibrated. */
  judgeTask?: object;
  /** Where the calls and cache hits of the page are recorded; the provider factory and the page's sink write into it. */
  telemetryStore?: TelemetryStore;
}

async function mount(options: Options = {}) {
  const { answers = [verdict()], variants = [lead], task, withKey = true, withOllama = false, messages = en, noProfile = false, withoutStore = false } = options;
  const explanationStore = options.explanationStore ?? explanationStoreOn(memoryDocumentStore());
  const loadText = "loadText" in options ? options.loadText : async (id: string) => texts[id] ?? "";
  const fake = fakeAiProvider({ structured: answers, ...(options.embeddings ? { embeddings: options.embeddings } : {}) });
  const telemetry = options.telemetryStore ? telemetrySinkOn(options.telemetryStore) : undefined;
  const factory = vi.fn<AiProviderFactory>(telemetry ? withTelemetry((): AiProvider => fake.provider, telemetry.sink) : (): AiProvider => fake.provider);
  window.history.replaceState(null, "", "/");
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    ...(withKey || withOllama || options.embeddings ? { [KEYS_STORAGE_KEY]: JSON.stringify({ ...(withKey ? { [AI_KEY_VARS.anthropic]: PLACEHOLDER } : {}), ...(withOllama || options.embeddings ? { [AI_KEY_VARS.ollama]: PLACEHOLDER } : {}) }) } : {}),
    ...(task || options.embeddings || options.judgeTask ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ ...(task ? { explanation: task } : {}), ...(options.judgeTask ? { judge: options.judgeTask } : {}), ...(options.embeddings ? { embedding: { provider: "ollama", model: "fake-embed", enabled: true, costLimitUsd: 0 } } : {}) }) } : {}),
  });
  const profileStore: ProfileStore = options.profileStore ?? profileStoreOn(memoryDocumentStore());
  if (!noProfile && !options.profileStore) await profileStore.save(profile(variants));
  render(
    <App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} profileStore={profileStore} {...(options.labelStore ? { labelStore: options.labelStore } : {})} {...(withoutStore ? {} : { explanationStore })} createAiProvider={factory} {...(telemetry ? { telemetrySink: telemetry.sink } : {})} {...(loadText ? { loadText } : {})} plugins={[]} />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return { root: container, fake, factory, profileStore, explanationStore, settled: telemetry?.settled ?? (async () => undefined) };
}

const rowOf = (root: HTMLElement, title: string) => [...root.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector(".name")?.textContent === title)!;
const openDetail = async (root: HTMLElement, title: string) => {
  act(() => rowOf(root, title).click());
  await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
};
const explainButtons = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>("button.explain-fit")];
const waitForText = (root: HTMLElement) => vi.waitFor(() => expect(explainButtons(root)[0]?.disabled).toBe(false));
/** For a task that cannot run: the buttons stay off, and the reason is said once the text is there. */
const waitForReason = (root: HTMLElement) => vi.waitFor(() => expect(root.querySelector(".explanation [data-part='unavailable']")).not.toBeNull());

describe("explaining the fit of a posting", () => {
  it("shows all parts of the verdict with the quote and fact of every met statement, marking only what the skill list confirms as supported", async () => {
    const { root, fake } = await mount();
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());

    const panel = root.querySelector<HTMLElement>(".explanation-result")!;
    const text = panel.textContent ?? "";
    expect(text).toContain("Fit score82 of 100");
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
    expect(first?.getAttribute("data-status")).toBe("unchecked");
    expect(first?.querySelector(".flag")).toBeNull();
    const supported = [...panel.querySelectorAll<HTMLElement>("li.statement[data-status='supported']")];
    expect(supported).toHaveLength(1);
    expect(supported[0]?.textContent).toContain("TypeScript");
    expect(supported[0]?.querySelector(".flag.supported")?.textContent).toBe("Supported");
    expect(text).toContain("Statements without a flag");
    expect(fake.requests).toHaveLength(1);
  });

  it("sets the explanation in the shared AI container and codes met must-haves green and missing ones red, each with a text marker", async () => {
    const { root } = await mount();
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());

    const part = root.querySelector<HTMLElement>(".ai-part")!;
    expect(part.querySelector(".ai-badge")?.textContent).toBe("AI");
    expect(part.querySelector("[data-part=ai-source]")?.textContent).toMatch(/ · /);
    const list = (kind: string, tier: string) => part.querySelector<HTMLElement>(`.requirements[data-kind=${kind}][data-tier=${tier}]`)!;
    // The icon is decorative: the heading's words say met or missing once, and the icon is hidden from screen readers.
    expect(list("met", "must").querySelector(".req-marker")?.getAttribute("aria-hidden")).toBe("true");
    expect(list("met", "must").querySelector("h4")?.textContent).not.toMatch(/Met\b/);
    expect(list("missing", "must").querySelector(".req-marker")?.getAttribute("aria-hidden")).toBe("true");
    expect(list("missing", "must").textContent).toContain("Customer success operations");
    expect(list("met", "nice").querySelector(".req-marker")?.getAttribute("aria-hidden")).toBe("true");
    expect(list("missing", "nice").textContent).toContain("Open source");

    // Collapsing keeps the result and makes no new request; the posting text sits outside the container.
    const requests = (root.querySelector(".ai-part-body") as HTMLElement).innerHTML;
    act(() => part.querySelector<HTMLButtonElement>(".ai-toggle")!.click());
    expect(part.querySelector<HTMLElement>(".ai-part-body")!.hidden).toBe(true);
    act(() => part.querySelector<HTMLButtonElement>(".ai-toggle")!.click());
    expect(part.querySelector(".ai-part-body")!.innerHTML).toBe(requests);
    expect(part.contains(root.querySelector(".posting-section"))).toBe(false);
  });

  it("marks an undecided statement as similar with the embedding task's model, and shows a borderline one as similar with the note not fully checked", async () => {
    const answers = [verdict({ mustHavesMet: [statement("Roadmap planning", "You plan the roadmap", "pos-lead"), statement("Mentoring", "You mentor juniors", "pos-lead")], niceToHavesMet: [] })];
    // The vectors of claim and quote of each statement: cosines 1 and 0.8, against the default thresholds 0.88 and 0.78, so similar, then borderline.
    const embeddings = [{ vectors: [[1, 0], [1, 0], [1, 0], [4, 3]] }];
    const { root, fake } = await mount({ answers, embeddings, loadText: async () => "You plan the roadmap. You mentor juniors." });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());

    const [similar, borderline] = [...root.querySelectorAll<HTMLElement>("li.statement")];
    expect(similar?.getAttribute("data-status")).toBe("similar");
    expect(similar?.querySelector(".flag.similar")?.textContent).toBe("Similar");
    expect(similar?.querySelector("[data-part=note]")).toBeNull();
    expect(borderline?.getAttribute("data-status")).toBe("similar");
    expect(borderline?.querySelector("[data-part=note]")?.textContent).toBe("not fully checked");
    expect(fake.requests.filter((request) => "texts" in request)).toHaveLength(1);
  });

  it("makes no judge call while the judge is not calibrated, also with the judge task on, and says so in German", async () => {
    const answers = [verdict({ mustHavesMet: [statement("Mentoring", "You mentor juniors", "pos-lead")], niceToHavesMet: [] })];
    const embeddings = [{ vectors: [[1, 0], [4, 3]] }];
    const judge = { provider: "ollama", model: "judge-model:1b", enabled: true, costLimitUsd: 0.5 };
    const { root, fake } = await mount({ answers, embeddings, messages: de, judgeTask: judge, loadText: async () => "You mentor juniors." });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());

    const borderline = root.querySelector<HTMLElement>("li.statement");
    expect(borderline?.getAttribute("data-status")).toBe("similar");
    expect(borderline?.querySelector("[data-part=note]")?.textContent).toBe("nicht vollständig geprüft");
    // Only the explanation's own request: the judge was never asked.
    expect(fake.requests.filter((request) => "prompt" in request)).toHaveLength(1);
  });

  it("shows a synonym as supported in German, and drops the note when every statement is decided", async () => {
    const answers = [verdict({ mustHavesMet: [statement("Kubernetes", "You run K8s clusters", "pos-lead")], niceToHavesMet: [statement("Personalführung", "Team Lead experience", "pos-lead")] })];
    const { root } = await mount({ answers, messages: de, loadText: async () => `${POSTING_TEXT}\nYou run K8s clusters and bring Team Lead experience.` });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());

    expect([...root.querySelectorAll(".flag.supported")].map((flag) => flag.textContent)).toEqual(["Belegt", "Belegt"]);
    expect(root.querySelector(".explanation-result")?.textContent).not.toContain("Aussagen ohne Markierung");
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
    // A list holding an unsupported statement gets no green "met" marker: colour and text agree.
    expect(root.querySelector(".requirements[data-tier=must][data-kind=met]")).toBeNull();
    expect(root.querySelector(".requirements[data-tier=must][data-kind=check] .req-marker")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("sends the posting text and the facts of the variant to the provider and model of the explanation task, in the UI language", async () => {
    const { root, fake, factory } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.25 }, messages: de });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    expect(root.querySelector(".explanation")?.textContent).toContain("Anthropic (claude-sonnet-5-5)");
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));

    expect(factory).toHaveBeenCalledWith("anthropic", PLACEHOLDER, undefined, { task: "explanation", promptVersion: expect.stringMatching(/^explanation@/) });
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
    await waitForReason(root);
    expect(explainButtons(root)[0]!.disabled).toBe(true);

    act(() => explainButtons(root)[0]!.click());

    expect(root.querySelector(".explanation .notice")?.textContent).toContain("The explanation task is switched off");
    expect(explainButtons(root)[0]!.closest(".ai-part")!.querySelector("[data-part=ai-source]")).toBeNull();
    expect(root.querySelector(".explanation-result")).toBeNull();
    expect(root.querySelector(".explanation .problem")).toBeNull();
    expect(fake.requests).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();
  });

  it("says before any press that the provider has no key in this visit, turns the buttons off and sends nothing", async () => {
    const { root, fake } = await mount({ withKey: false, loadText: async () => `${POSTING_TEXT}\n${"More about the company. ".repeat(800)}` });
    await openDetail(root, "Fleet Tools Lead");
    await waitForReason(root);
    await vi.waitFor(() => expect(root.querySelector(".explanation")?.textContent).toContain("only its first"));

    const unavailable = root.querySelector(".explanation [data-part='unavailable']");
    expect(unavailable?.textContent).toContain("Anthropic is not set up in this visit");
    expect(explainButtons(root)[0]!.closest(".ai-part")!.querySelector("[data-part=ai-source]")).toBeNull();
    expect(unavailable?.textContent).toContain("a reload forgets it");
    expect(explainButtons(root).every((button) => button.disabled)).toBe(true);

    act(() => explainButtons(root)[0]!.click());
    expect(root.querySelectorAll(".explanation .notice")).toHaveLength(1);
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

const explainOnce = async (root: HTMLElement) => {
  await openDetail(root, "Fleet Tools Lead");
  await waitForText(root);
  act(() => explainButtons(root)[0]!.click());
  await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());
};

/** Reopens the page of the posting with what an earlier visit left in the stores. */
const reopen = async (first: Awaited<ReturnType<typeof mount>>, options: Options = {}) => {
  const next = await mount({ ...options, profileStore: first.profileStore, explanationStore: first.explanationStore });
  await openDetail(next.root, "Fleet Tools Lead");
  return next;
};

describe("stored explanations", () => {
  it("shows the stored verdict when the posting is opened again with unchanged inputs, and makes no provider call", async () => {
    const first = await mount();
    await explainOnce(first.root);
    expect(first.fake.requests).toHaveLength(1);

    const again = await reopen(first, { answers: [] });
    await vi.waitFor(() => expect(again.root.querySelector(".explanation-result")).not.toBeNull());

    const panel = again.root.querySelector<HTMLElement>(".explanation-result")!;
    expect(panel.textContent).toContain("Fit score82 of 100");
    expect(panel.textContent).toContain("A close fit. The lead role matches the profile.");
    expect(panel.querySelector("li.statement q")?.textContent).toBe("led a team of engineers for at least a year");
    expect(panel.textContent).toContain("no request was made");
    expect(explainButtons(again.root)).toHaveLength(0);
    expect(again.fake.requests).toHaveLength(0);
    expect(again.factory).not.toHaveBeenCalled();
  });

  it("shows nothing of a fresh verdict being stored, and the next press asks the provider again once the stored one is gone", async () => {
    const first = await mount();
    await explainOnce(first.root);
    expect(first.root.textContent).not.toContain("no request was made");
    expect(await first.explanationStore.dataset()).toMatchObject({ explanations: [{ postingId: "fakeboard:b1", variantId: "lead", model: "claude-sonnet-5-5" }] });
  });

  it("uses the stored verdict when the task is switched off or has no key, since nothing is sent", async () => {
    const first = await mount();
    await explainOnce(first.root);
    const off = await reopen(first, { answers: [], task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: false, costLimitUsd: 0.25 } });
    await vi.waitFor(() => expect(off.root.querySelector(".explanation-result")).not.toBeNull());
    expect(off.fake.requests).toHaveLength(0);
  });

  it("offers a new explanation, not the stored one, when the text of the posting changed", async () => {
    const first = await mount();
    await explainOnce(first.root);
    const changed = await reopen(first, { answers: [verdict({ score: 31 })], loadText: async () => `${POSTING_TEXT}\nA new requirement: You know Rust.` });
    await waitForText(changed.root);
    expect(changed.root.querySelector(".explanation-result")).toBeNull();
    expect(explainButtons(changed.root)).toHaveLength(1);
    act(() => explainButtons(changed.root)[0]!.click());
    await vi.waitFor(() => expect(changed.root.querySelector(".explanation-result")).not.toBeNull());
    expect(changed.root.textContent).toContain("Fit score31 of 100");
    expect(changed.fake.requests).toHaveLength(1);
  });

  it("offers a new explanation when the profile version changed", async () => {
    const first = await mount();
    await explainOnce(first.root);
    await first.profileStore.save(profile([lead]));
    const changed = await reopen(first, { answers: [verdict({ score: 44 })] });
    await waitForText(changed.root);
    // The last stored verdict is shown as out of date, with the button to explain again; no request is made.
    await vi.waitFor(() => expect(changed.root.querySelector(".explanation-result")).not.toBeNull());
    expect(changed.root.querySelector(".explanation-result")?.textContent).toContain("Fit score82 of 100");
    expect(changed.root.querySelector("[data-part='stale']")?.textContent).toContain("earlier version of your profile");
    expect(explainButtons(changed.root)).toHaveLength(1);
    expect(explainButtons(changed.root)[0]?.textContent).toBe("Explain again");
    expect(changed.fake.requests).toHaveLength(0);
    act(() => explainButtons(changed.root)[0]!.click());
    await vi.waitFor(() => expect(changed.root.querySelector(".explanation-result")?.textContent).toContain("Fit score44 of 100"));
    expect(changed.root.querySelector("[data-part='stale']")).toBeNull();
    expect(explainButtons(changed.root)).toHaveLength(0);
  });

  it("does not show a stored verdict of another text or model as out of date", async () => {
    const first = await mount();
    await explainOnce(first.root);
    await first.profileStore.save(profile([lead]));
    const other = await reopen(first, { answers: [], task: { provider: "anthropic", model: "claude-opus-5-5", enabled: true, costLimitUsd: 0.25 } });
    await waitForText(other.root);
    expect(other.root.querySelector(".explanation-result")).toBeNull();
    expect(explainButtons(other.root)).toHaveLength(1);
  });

  it("offers a new explanation when the model of the task changed", async () => {
    const first = await mount();
    await explainOnce(first.root);
    const changed = await reopen(first, { answers: [verdict({ score: 55 })], task: { provider: "anthropic", model: "claude-haiku-5-5", enabled: true, costLimitUsd: 0.25 } });
    await waitForText(changed.root);
    expect(changed.root.querySelector(".explanation-result")).toBeNull();
    act(() => explainButtons(changed.root)[0]!.click());
    await vi.waitFor(() => expect(changed.root.textContent).toContain("Fit score55 of 100"));
    expect((changed.fake.requests[0] as { model: string }).model).toBe("claude-haiku-5-5");
  });

  it("keeps the verdicts of the variants apart: another variant has none until it is explained", async () => {
    const first = await mount({ variants: [lead, platform], answers: [verdict({ score: 70 })] });
    await openDetail(first.root, "Fleet Tools Lead");
    await waitForText(first.root);
    act(() => explainButtons(first.root)[0]!.click());
    await vi.waitFor(() => expect(first.root.querySelector(".explanation-result")).not.toBeNull());
    // The explained variant has its verdict; the other one still offers its button.
    expect(explainButtons(first.root).map((button) => button.textContent)).toEqual(["Explain fit: Platform engineering"]);

    const again = await reopen(first, { variants: [lead, platform], answers: [] });
    await vi.waitFor(() => expect(again.root.querySelector(".explanation-result")).not.toBeNull());
    expect(again.root.querySelectorAll(".explanation-result")).toHaveLength(1);
    expect(again.root.querySelector(".explanation-result")?.getAttribute("data-variant")).toBe("lead");
    expect(explainButtons(again.root).map((button) => button.textContent)).toEqual(["Explain fit: Platform engineering"]);
    expect(again.fake.requests).toHaveLength(0);
  });

  it("does not use a stored explanation of another posting", async () => {
    const first = await mount();
    await explainOnce(first.root);
    const other = await mount({ profileStore: first.profileStore, explanationStore: first.explanationStore });
    await openDetail(other.root, "Data Analyst");
    await vi.waitFor(() => expect(explainButtons(other.root)[0]?.disabled).toBe(false));
    expect(other.root.querySelector(".explanation-result")).toBeNull();
  });

  it("explains again on every press when the page has no store, and says nothing of storing", async () => {
    const first = await mount({ withoutStore: true });
    await explainOnce(first.root);
    expect(first.root.querySelector(".explanation")?.textContent).not.toContain("stored in this browser");
    expect(await first.explanationStore.dataset()).toMatchObject({ explanations: [] });
  });

  it("still shows the verdict when it cannot be stored, and says so", async () => {
    const broken = explanationStoreOn({ ...memoryDocumentStore(), put: () => Promise.reject(new Error("full")) });
    const { root } = await mount({ explanationStore: broken });
    await explainOnce(root);
    expect(root.querySelector(".explanation-result")?.textContent).toContain("Fit score82 of 100");
    expect(root.querySelector(".explanation")?.textContent).toContain("could not be stored");
  });

  it("tells that stored verdicts are kept in the browser and when they stop being used, in both languages", async () => {
    const { root } = await mount();
    await openDetail(root, "Fleet Tools Lead");
    expect(root.querySelector(".explanation")?.textContent).toContain(en.explanation.keeps);
    const german = await mount({ messages: de });
    await openDetail(german.root, "Fleet Tools Lead");
    expect(german.root.querySelector(".explanation")?.textContent).toContain(de.explanation.keeps);
  });
});

describe("the cost guard of the explanation", () => {
  const dear = { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.0001 };

  it("asks before the call when the estimate is above the limit of the task, and sends nothing until it is confirmed", async () => {
    const { root, fake } = await mount({ task: dear });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    act(() => explainButtons(root)[0]!.click());

    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).not.toBeNull());
    const ask = root.querySelector<HTMLElement>(".explanation-cost")!;
    expect(ask.textContent).toContain("above the limit of this task");
    expect(ask.textContent).toContain("Estimated cost: up to");
    expect(ask.textContent).toContain("Limit of this task: ");
    expect(fake.requests).toHaveLength(0);

    act(() => ask.querySelector<HTMLButtonElement>("[data-choice='confirm']")!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());
    expect(root.querySelector(".explanation-cost")).toBeNull();
    expect(fake.requests).toHaveLength(1);
  });

  it("sends nothing when the question is declined, and asks again on the next press", async () => {
    const { root, fake } = await mount({ task: dear });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).not.toBeNull());

    act(() => root.querySelector<HTMLButtonElement>(".explanation-cost [data-choice='decline']")!.click());

    expect(root.querySelector(".explanation-cost")).toBeNull();
    expect(root.querySelector(".explanation-result")).toBeNull();
    expect(fake.requests).toHaveLength(0);
    expect(explainButtons(root)[0]?.disabled).toBe(false);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).not.toBeNull());
    expect(fake.requests).toHaveLength(0);
  });

  it("asks when the price of the model is not known, in the language of the page", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-unpriced-7", enabled: true, costLimitUsd: 5 }, messages: de });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")?.textContent).toContain("Der Preis dieses Modells ist nicht bekannt"));
    expect(root.querySelector(".explanation-cost")?.textContent).toContain("Geschätzte Kosten: unbekannt");
    expect(fake.requests).toHaveLength(0);
  });

  it("does not ask when the estimate is within the limit or the model is local", async () => {
    const { root, fake } = await mount();
    await explainOnce(root);
    expect(root.querySelector(".explanation-cost")).toBeNull();
    expect(fake.requests).toHaveLength(1);
  });

  it("does not ask for a stored verdict: it costs nothing", async () => {
    const first = await mount();
    await explainOnce(first.root);
    const again = await reopen(first, { answers: [], task: dear });
    await vi.waitFor(() => expect(again.root.querySelector(".explanation-result")).not.toBeNull());
    expect(again.root.querySelector(".explanation-cost")).toBeNull();
  });
});

describe("the estimate before the press", () => {
  const dear = { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.0001 };
  const local = { provider: "ollama", model: "qwen3:14b", enabled: true, costLimitUsd: 0 };
  const estimateOf = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-part='estimate']");
  const dollarsIn = (text: string | null | undefined) => Number(/\$(\d+\.\d+)/.exec(text ?? "")?.[1]);

  it("shows the estimate and the limit before any press, without a request, and no extra step below the limit", async () => {
    const { root, fake } = await mount();
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    expect(estimateOf(root)?.textContent).toMatch(/^Estimated cost: up to \$0\.\d+, within the limit of this task \(\$0\.25\)\.$/);
    expect(estimateOf(root)?.getAttribute("data-status")).toBe("within-limit");
    expect(root.querySelector("[data-part='local-note']")).toBeNull();
    expect(fake.requests).toHaveLength(0);

    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());
    expect(root.querySelector(".explanation-cost")).toBeNull();
    expect(fake.requests).toHaveLength(1);
  });

  it("says before the press that an estimate above the limit asks for a confirmation, and still asks on the press", async () => {
    const { root, fake } = await mount({ task: dear });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    expect(estimateOf(root)?.textContent).toMatch(/above the limit of this task \(\$0\.0001\): you are asked to confirm before anything is sent\./);
    expect(estimateOf(root)?.getAttribute("data-status")).toBe("needs-confirmation");
    expect(fake.requests).toHaveLength(0);

    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-cost")).not.toBeNull());
    expect(fake.requests).toHaveLength(0);
  });

  it("says that the price of a model is unknown, before the press", async () => {
    const { root } = await mount({ task: { ...dear, model: "claude-unpriced-7", costLimitUsd: 5 } });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    expect(estimateOf(root)?.textContent).toContain("price of claude-unpriced-7 is not known");
  });

  /** Mounts the page (which replaces an earlier one), opens the posting and reads the estimate before the press. */
  const estimateFor = async (options: Options) => {
    const { root } = await mount(options);
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    return dollarsIn(estimateOf(root)?.textContent);
  };
  const filler = (times: number) => `${POSTING_TEXT}\n${"More about the company and its benefits. ".repeat(times)}`;

  it("estimates from the posting length, up to the limit of the text that is sent", async () => {
    const short = await estimateFor({});
    const medium = await estimateFor({ loadText: async () => filler(100) });
    const long = await estimateFor({ loadText: async () => filler(2000) });
    const longer = await estimateFor({ loadText: async () => filler(6000) });
    expect(short).toBeLessThan(medium);
    expect(medium).toBeLessThan(long);
    expect(longer).toBe(long);
  });

  it("estimates from the size of the profile: more facts in the variant cost more", async () => {
    const small = await estimateFor({});
    const manySkills = Array.from({ length: 40 }, (_, index) => ({ id: `skill-extra-${index}`, name: `Invented skill ${index}`, years: 2 }));
    const extra = parseProfile({
      schemaVersion: PROFILE_SCHEMA_VERSION,
      profileId: "explain-tests",
      profileVersion: 1,
      master: { positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }], skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }, ...manySkills], languages: [], education: [], certifications: [], contact: [] },
      variants: [{ ...lead, factIds: ["pos-lead", "skill-ts", ...manySkills.map((skill) => skill.id)] }],
    });
    const store = profileStoreOn(memoryDocumentStore());
    await store.save(extra);
    expect(small).toBeLessThan(await estimateFor({ profileStore: store }));
  });

  it("uses the pinned model of the task: a cheaper model estimates less", async () => {
    const sonnet = await estimateFor({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 1 } });
    const haiku = await estimateFor({ task: { provider: "anthropic", model: "claude-haiku-5-5", enabled: true, costLimitUsd: 1 } });
    expect(haiku).toBeLessThan(sonnet);
  });

  it("shows no price and the quality note for a local model, and sends without asking", async () => {
    const { root, fake } = await mount({ task: local, withKey: false, withOllama: true });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);

    expect(estimateOf(root)).toBeNull();
    const note = root.querySelector<HTMLElement>("[data-part='local-note']");
    expect(note?.textContent).toContain("qwen3:14b runs locally with Ollama");
    expect(note?.textContent).toContain("quality of the explanation depends on that model");
    expect(root.querySelector(".explanation")?.textContent).not.toMatch(/\$/);

    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());
    expect(root.querySelector(".explanation-cost")).toBeNull();
    expect(fake.requests).toHaveLength(1);
  });

  it("names the variant on each estimate when there are several, and shows none for an explained variant", async () => {
    const { root } = await mount({ variants: [lead, platform] });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    const lines = [...root.querySelectorAll<HTMLElement>("[data-part='estimate']")].map((line) => line.textContent);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Engineering lead: Estimated cost/);
    expect(lines[1]).toMatch(/^Platform engineering: Estimated cost/);

    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());
    expect([...root.querySelectorAll("[data-part='estimate']")]).toHaveLength(1);
  });

  it("shows no estimate when the task cannot run, a stored verdict, or no key", async () => {
    const off = await mount({ task: { ...dear, enabled: false } });
    await openDetail(off.root, "Fleet Tools Lead");
    await waitForReason(off.root);
    expect(estimateOf(off.root)).toBeNull();
    const noKey = await mount({ withKey: false });
    await openDetail(noKey.root, "Fleet Tools Lead");
    await waitForReason(noKey.root);
    expect(estimateOf(noKey.root)).toBeNull();
  });

  it("words the estimate and the local note in German", async () => {
    const above = await mount({ task: dear, messages: de });
    await openDetail(above.root, "Fleet Tools Lead");
    await waitForText(above.root);
    expect(estimateOf(above.root)?.textContent).toContain("über dem Limit dieser Aufgabe");
    const onLocal = await mount({ task: local, withKey: false, withOllama: true, messages: de });
    await openDetail(onLocal.root, "Fleet Tools Lead");
    await waitForText(onLocal.root);
    expect(onLocal.root.querySelector("[data-part='local-note']")?.textContent).toContain("läuft lokal mit Ollama");
  });
});

describe("a posting text that is cut", () => {
  const longText = `${POSTING_TEXT}\n${"More about the company and its benefits. ".repeat(500)}`;
  const limit = MAX_EXPLANATION_POSTING_CHARS.toLocaleString("en");

  it("says before the press that only the start is sent, and in the verdict that it was cut", async () => {
    const { root, fake } = await mount({ loadText: async () => longText });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    expect(root.querySelector(".explanation")?.textContent).toContain(`only its first ${limit} characters are sent`);

    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")).not.toBeNull());

    expect(root.querySelector(".explanation-result")?.textContent).toContain(`cut after ${limit} characters`);
    expect((fake.requests[0] as { prompt: string }).prompt).toContain("the rest was not sent");
  });

  it("still says so when the verdict comes from the store", async () => {
    const first = await mount({ loadText: async () => longText });
    await explainOnce(first.root);
    const again = await reopen(first, { answers: [], loadText: async () => longText });
    await vi.waitFor(() => expect(again.root.querySelector(".explanation-result")).not.toBeNull());
    expect(again.root.querySelector(".explanation-result")?.textContent).toContain(`cut after ${limit} characters`);
  });

  it("says nothing of a cut for a posting within the limit", async () => {
    const { root } = await mount();
    await explainOnce(root);
    expect(root.querySelector(".explanation")?.textContent).not.toContain("characters");
  });

  it("words the note in German for a German page", async () => {
    const { root } = await mount({ loadText: async () => longText, messages: de });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    expect(root.querySelector(".explanation")?.textContent).toContain(`ersten ${MAX_EXPLANATION_POSTING_CHARS.toLocaleString("de")} Zeichen`);
  });
});

describe("rating from the explanation", () => {
  const panelOf = (root: HTMLElement, variantId = lead.id) => root.querySelector<HTMLElement>(`.explanation-result[data-variant="${variantId}"]`)!;
  const panelButton = (root: HTMLElement, rating: number, variantId = lead.id) => panelOf(root, variantId).querySelector<HTMLButtonElement>(`.rating button[data-rating="${rating}"]`);
  const pressedIn = (scope: ParentNode, variantId = lead.id) =>
    [...scope.querySelectorAll(`.rating[data-variant="${variantId}"] button[data-rating]`)].filter((button) => button.getAttribute("aria-pressed") === "true").map((button) => button.getAttribute("data-rating"));

  it("creates the label of the posting and variant with the frozen posting, and shows it in the panel and in the rating of the detail view", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const { root } = await mount({ labelStore });
    await explainOnce(root);
    expect(pressedIn(panelOf(root))).toEqual([]);

    act(() => panelButton(root, 3)?.click());

    await vi.waitFor(() => expect(pressedIn(panelOf(root))).toEqual(["3"]));
    const labels = await labelStore.list();
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({ variantId: "lead", rating: 3, snapshot: { id: "fakeboard:b1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH", text: POSTING_TEXT } });
    // The rating of the detail view is the same label.
    expect(pressedIn(root.querySelector<HTMLElement>(".detail-ratings")!)).toEqual(["3"]);
  });

  it("updates the existing label instead of adding one, and keeps the first snapshot", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    await labelStore.rate({ variantId: "lead", postingId: backend.id, rating: 1, ratedOn: "2026-12-01", snapshot: snapshotOf(backend, "The text as it was when first rated.") });
    const { root } = await mount({ labelStore });
    await explainOnce(root);
    await vi.waitFor(() => expect(pressedIn(panelOf(root))).toEqual(["1"]));

    act(() => panelButton(root, 2)?.click());

    await vi.waitFor(() => expect(pressedIn(panelOf(root))).toEqual(["2"]));
    const labels = await labelStore.list();
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({ rating: 2, snapshot: { text: "The text as it was when first rated." } });
  });

  it("shows an existing rating of the variant when the stored explanation is opened again", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const first = await mount({ labelStore });
    await explainOnce(first.root);
    act(() => panelButton(first.root, 0)?.click());
    await vi.waitFor(async () => expect(await labelStore.list()).toHaveLength(1));

    const again = await reopen(first, { answers: [], labelStore });

    await vi.waitFor(() => expect(pressedIn(panelOf(again.root))).toEqual(["0"]));
    expect(again.fake.requests).toHaveLength(0);
  });

  it("rates each variant on its own panel and removes the rating from the panel", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const { root } = await mount({ variants: [lead, platform], labelStore, answers: [verdict(), verdict({ score: 60 })] });
    await openDetail(root, "Fleet Tools Lead");
    await waitForText(root);
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(panelOf(root, "lead")).not.toBeNull());
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(panelOf(root, "platform")).not.toBeNull());

    act(() => panelButton(root, 2, "platform")?.click());
    await vi.waitFor(() => expect(pressedIn(panelOf(root, "platform"), "platform")).toEqual(["2"]));
    expect(pressedIn(panelOf(root, "lead"), "lead")).toEqual([]);
    expect((await labelStore.list()).map((label) => [label.variantId, label.rating])).toEqual([["platform", 2]]);

    act(() => panelOf(root, "platform").querySelector<HTMLButtonElement>("button.rate-remove")?.click());
    await vi.waitFor(() => expect(pressedIn(panelOf(root, "platform"), "platform")).toEqual([]));
    expect(await labelStore.list()).toEqual([]);
  });

  it("offers no rating where the page has no label store", async () => {
    const { root } = await mount();
    await explainOnce(root);
    expect(panelOf(root).querySelector(".rating")).toBeNull();
  });

  it("words the rating of the panel in German", async () => {
    const { root } = await mount({ labelStore: labelStoreOn(memoryDocumentStore()), messages: de });
    await explainOnce(root);
    expect(panelOf(root).querySelector("[data-part='rating'] h4")?.textContent).toBe("Deine Bewertung");
  });
});

describe("the fit score of the explanation", () => {
  it("is shown under its own label, apart from the total score of the risk breakdown", async () => {
    const { root } = await mount({ answers: [verdict({ score: 77 })] });
    await explainOnce(root);

    const fit = root.querySelector<HTMLElement>(".explanation-result [data-part='fit-score']")!;
    expect(fit.querySelector("h4")?.textContent).toBe("Fit score");
    expect(fit.textContent).toContain("77 of 100");
    expect(fit.textContent).not.toContain("Total score");
    expect(root.querySelector(".risk-figure[data-figure='total']")?.textContent).toContain("Total score");
  });

  it("is worded in German", async () => {
    const { root } = await mount({ messages: de });
    await explainOnce(root);
    expect(root.querySelector(".explanation-result [data-part='fit-score'] h4")?.textContent).toBe("Passungswert");
  });
});

describe("suggested skills as questions", () => {
  const suggestion = (skill: string, quote: string, reason = "Your position shows work that needs it.") => ({ skill, reason, quote });
  const mentoring = suggestion("Mentoring", "led a team of engineers for at least a year");
  const nodejs = suggestion("Node.js", "TypeScript or Node.js");
  const budgeting = suggestion("Budgeting", "owns the department budget");
  const questions = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".suggested-skill")];
  const confirmButton = (root: HTMLElement, skill: string) => root.querySelector<HTMLButtonElement>(`.suggested-skill[data-skill="${skill}"] button.confirm-skill`)!;

  it("shows each skill as a question with the reason and the quote, flags a quote that is not in the posting, and leaves out a skill the profile lists", async () => {
    const { root } = await mount({ answers: [verdict({ suggestedSkills: [mentoring, budgeting, suggestion("typescript", "TypeScript or Node.js")] })] });
    await explainOnce(root);

    const [first, second, ...rest] = questions(root);
    expect(rest).toHaveLength(0);
    expect(first?.textContent).toContain("Do you have Mentoring?");
    expect(first?.textContent).toContain("Your position shows work that needs it.");
    expect(first?.querySelector("q")?.textContent).toBe("led a team of engineers for at least a year");
    expect(first?.querySelector(".flag")).toBeNull();
    expect(second?.textContent).toContain("Do you have Budgeting?");
    expect(second?.querySelector(".flag.unsupported")).not.toBeNull();
    expect(second?.textContent).toContain("The quote is not in the posting.");
    expect(root.textContent).not.toContain("Do you have typescript?");
  });

  it("shows no part when the verdict suggests nothing", async () => {
    const { root } = await mount();
    await explainOnce(root);
    expect(root.querySelector("[data-part='suggested-skills']")).toBeNull();
  });

  it("adds exactly one skill fact with one click, raises the profile version once, keeps the variants and persists the profile", async () => {
    const { root, profileStore, fake } = await mount({ answers: [verdict({ suggestedSkills: [mentoring, nodejs] })] });
    await explainOnce(root);
    const before = (await profileStore.load())!;

    act(() => confirmButton(root, "Mentoring").click());
    await vi.waitFor(() => expect(root.querySelector("[data-part='skill-added']")).not.toBeNull());

    const after = (await profileStore.load())!;
    expect(after.master.skills).toEqual([...before.master.skills, { id: "skill-mentoring", name: "Mentoring" }]);
    expect(after.profileVersion).toBe(before.profileVersion + 1);
    expect(after.variants).toEqual(before.variants);
    expect(after.master.positions).toEqual(before.master.positions);
    expect(fake.requests).toHaveLength(1);
  });

  it("keeps the verdict on screen as out of date after the confirmation, offers a new run and does not suggest the confirmed skill again", async () => {
    const { root, fake } = await mount({ answers: [verdict({ suggestedSkills: [mentoring, nodejs] }), verdict({ score: 90, suggestedSkills: [mentoring, nodejs] })] });
    await explainOnce(root);
    act(() => confirmButton(root, "Mentoring").click());
    await vi.waitFor(() => expect(root.querySelector("[data-part='skill-added']")).not.toBeNull());

    // The verdict made for the earlier profile stays, marked as out of date; the notes say why, and the button is back.
    expect(root.querySelector(".explanation-result")).not.toBeNull();
    expect(root.querySelector("[data-part='skill-added']")?.textContent).toContain("Mentoring is now in your profile");
    expect(root.querySelector("[data-part='skill-added']")?.textContent).toContain("out of date");
    expect(root.querySelector("[data-part='stale']")?.textContent).toContain("Mentoring");
    expect(root.querySelector("[data-part='stale']")?.textContent).toContain("out of date");
    expect(questions(root).map((item) => item.getAttribute("data-skill"))).toEqual(["Node.js"]);
    expect(explainButtons(root)).toHaveLength(1);
    expect(explainButtons(root)[0]?.textContent).toBe("Explain again");
    expect(fake.requests).toHaveLength(1);

    await vi.waitFor(() => expect(explainButtons(root)[0]?.disabled).toBe(false));
    act(() => explainButtons(root)[0]!.click());
    await vi.waitFor(() => expect(root.querySelector(".explanation-result")?.textContent).toContain("Fit score90 of 100"));
    expect(fake.requests).toHaveLength(2);
    // The model suggests Mentoring again; the profile lists it now, so only Node.js is asked.
    expect(questions(root).map((item) => item.getAttribute("data-skill"))).toEqual(["Node.js"]);
    expect(root.querySelector("[data-part='skill-added']")).toBeNull();
    expect(root.querySelector("[data-part='stale']")).toBeNull();
  });

  it("lets several skills be confirmed in a row from one verdict, keeps the verdict and names every added skill, with no provider call", async () => {
    const { root, fake, profileStore } = await mount({ answers: [verdict({ suggestedSkills: [mentoring, nodejs] })] });
    await explainOnce(root);
    const before = (await profileStore.load())!;

    act(() => confirmButton(root, "Mentoring").click());
    await vi.waitFor(() => expect(questions(root).map((item) => item.getAttribute("data-skill"))).toEqual(["Node.js"]));
    act(() => confirmButton(root, "Node.js").click());
    await vi.waitFor(() => expect(root.querySelector("[data-part='stale']")?.textContent).toContain("Node.js"));

    expect(root.querySelector(".explanation-result")).not.toBeNull();
    expect(root.querySelector("[data-part='stale']")?.textContent).toContain("Mentoring, Node.js");
    expect(root.querySelector("[data-part='suggested-skills']")).toBeNull();
    expect(fake.requests).toHaveLength(1);
    const after = (await profileStore.load())!;
    expect(after.master.skills.map(({ name }) => name)).toEqual(["TypeScript", "Mentoring", "Node.js"]);
    expect(after.profileVersion).toBe(before.profileVersion + 2);
    expect(explainButtons(root)).toHaveLength(1);
  });

  it("does not add a skill twice when the button is clicked twice", async () => {
    const { root, profileStore } = await mount({ answers: [verdict({ suggestedSkills: [mentoring] })] });
    await explainOnce(root);
    const before = (await profileStore.load())!;
    const button = confirmButton(root, "Mentoring");
    act(() => {
      button.click();
      button.click();
    });
    await vi.waitFor(() => expect(root.querySelector("[data-part='skill-added']")).not.toBeNull());
    const after = (await profileStore.load())!;
    expect(after.master.skills.filter(({ name }) => name === "Mentoring")).toHaveLength(1);
    expect(after.profileVersion).toBe(before.profileVersion + 1);
  });

  it("says why when the profile cannot be saved, and keeps the verdict and the question", async () => {
    const real = profileStoreOn(memoryDocumentStore());
    await real.save(profile([lead]));
    const broken: ProfileStore = { ...real, save: () => Promise.reject(new Error("storage is full")) };
    const { root } = await mount({ profileStore: broken, answers: [verdict({ suggestedSkills: [mentoring] })] });
    await explainOnce(root);

    act(() => confirmButton(root, "Mentoring").click());
    await vi.waitFor(() => expect(root.querySelector(".suggested-skills .problem")?.textContent).toContain("storage is full"));
    expect(root.querySelector(".explanation-result")).not.toBeNull();
    expect(questions(root)).toHaveLength(1);
    expect(confirmButton(root, "Mentoring").disabled).toBe(false);
    expect((await real.load())?.master.skills.map(({ name }) => name)).toEqual(["TypeScript"]);
  });

  it("shows the questions again when the stored explanation is opened again", async () => {
    const first = await mount({ answers: [verdict({ suggestedSkills: [mentoring] })] });
    await explainOnce(first.root);
    const again = await reopen(first, { answers: [] });
    await vi.waitFor(() => expect(questions(again.root)).toHaveLength(1));
    expect(again.fake.requests).toHaveLength(0);
  });

  it("is worded in German", async () => {
    const { root } = await mount({ messages: de, answers: [verdict({ suggestedSkills: [mentoring] })] });
    await explainOnce(root);
    expect(root.querySelector(".suggested-skill")?.textContent).toContain("Hast du Mentoring?");
    expect(confirmButton(root, "Mentoring").textContent).toBe("Ja, Mentoring zu meinem Profil hinzufügen");
    act(() => confirmButton(root, "Mentoring").click());
    await vi.waitFor(() => expect(root.querySelector("[data-part='skill-added']")?.textContent).toContain("steht jetzt in deinem Profil"));
    expect(root.querySelector("[data-part='stale']")?.textContent).toContain("Mentoring");
    expect(root.querySelector("[data-part='stale']")?.textContent).toContain("veraltet");
    expect(explainButtons(root)[0]?.textContent).toBe("Passung erneut erklären");
  });
});

describe("telemetry of the explanation page", () => {
  const taskOf = (calls: readonly { task?: string | undefined; cacheHit: boolean }[]) => calls.map((call) => `${call.task ?? "none"}${call.cacheHit ? " (cache)" : ""}`);

  it("records the explanation and its embedding step as separate tasks with their prompt version, and a stored verdict shown again as one cache hit", async () => {
    const telemetryStore = memoryTelemetryStore();
    const answers = [verdict({ mustHavesMet: [statement("Roadmap planning", "You plan the roadmap", "pos-lead")], niceToHavesMet: [] })];
    const embeddings = [{ vectors: [[1, 0], [1, 0]] }];
    const first = await mount({ answers, embeddings, telemetryStore, loadText: async () => "You plan the roadmap." });
    await explainOnce(first.root);
    await first.settled();

    const sent = await telemetryStore.list();
    expect(taskOf(sent).sort()).toEqual(["embedding", "explanation"]);
    expect(sent.find((call) => call.task === "explanation")).toMatchObject({ operation: "structured", promptVersion: EXPLANATION_PROMPT_VERSION, cacheHit: false });
    expect(sent.find((call) => call.task === "embedding")).toMatchObject({ operation: "embeddings", cacheHit: false });
    // The view groups by task: one row each, none under "no task".
    expect(qualityByTaskAndProvider(sent).map((row) => row.task)).toEqual(["embedding", "explanation"]);

    const again = await reopen(first, { answers: [], telemetryStore, loadText: async () => "You plan the roadmap." });
    await vi.waitFor(() => expect(again.root.querySelector(".explanation-result")).not.toBeNull());
    await again.settled();

    const all = await telemetryStore.list();
    expect(all).toHaveLength(3);
    const hits = all.filter((call) => call.cacheHit);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ task: "explanation", promptVersion: EXPLANATION_PROMPT_VERSION, operation: "structured", model: "claude-sonnet-5-5", cost: { status: "estimated", usd: 0 }, latencyMs: 0 });
    expect(again.fake.requests).toHaveLength(0);
  });
});
