// @vitest-environment happy-dom
import { fakeAiProvider, jobSummary, memoryDocumentStore, openPositionStoreOn, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type OpenPositionStore } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { vi } from "vitest";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import type { RadarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

/** The clock of the examples: 2026-12-12, noon. */
const NOW = Date.UTC(2026, 11, 12, 12);
const NORTHWIND = "name:northwindrobotics";
const POSTING_TEXT = "Must-haves\nPeople leadership: You have led a team of engineers for at least a year.";

const posting = jobSummary({ source: "fakeboard", nativeId: "n1", company: "Northwind Robotics", title: "Fleet Tools Lead", url: "https://fakeboard.invalid/northwind/n1", board: "northwind" });
const row = jobRow({ id: posting.id, company: "Northwind Robotics", title: "Fleet Tools Lead", url: posting.url });
const view: RadarView = { rows: [row], sources: [sourceLine("fakeboard", "ok")], summaries: new Map([[posting.id, posting]]), fetchedAt: NOW - 86_400_000 };

const profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "risk-tests",
  profileVersion: 1,
  master: {
    positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
    skills: [],
    languages: [],
    education: [],
    certifications: [],
    contact: [],
  },
  variants: [{ id: "lead", label: "Engineering lead", targetRole: "Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead"] }],
});

const verdict = (score: number) =>
  JSON.stringify({
    mustHavesMet: [{ requirement: "People leadership", quote: "led a team of engineers for at least a year", factId: "pos-lead" }],
    mustHavesMissing: [],
    niceToHavesMet: [],
    niceToHavesMissing: [],
    impression: "A close fit.",
    score,
  });

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

async function explainWith(history: [string, number][], score: number, messages: Messages = en): Promise<HTMLElement> {
  const store: OpenPositionStore = openPositionStoreOn(memoryDocumentStore());
  for (const [day, open] of history) await store.record([{ company: NORTHWIND, open }], day);
  const profileStore = profileStoreOn(memoryDocumentStore());
  await profileStore.save(profile);
  const fake = fakeAiProvider({ structured: [verdict(score)] });
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ markView: "open", filters: { region: "" } }), [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: "placeholder-ai-key" }) });
  render(
    <App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} profileStore={profileStore} openPositionStore={store} createAiProvider={() => fake.provider} loadText={async () => POSTING_TEXT} plugins={[]} now={() => NOW} />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
  act(() => container?.querySelector<HTMLElement>("tbody tr")?.click());
  await vi.waitFor(() => expect(container?.querySelector<HTMLButtonElement>("button.explain-fit")?.disabled).toBe(false));
  // Wait for the history to be read, so that the trend is part of the first rendering of the verdict.
  await vi.waitFor(() => expect(container?.querySelector(".detail-open-positions")?.textContent).not.toContain("Reading the history"));
  act(() => container?.querySelector<HTMLElement>("button.explain-fit")?.click());
  await vi.waitFor(() => expect(container?.querySelector(".risk")).not.toBeNull());
  return container;
}

const figure = (root: HTMLElement, name: "fit" | "penalty" | "total") => root.querySelector(`.risk-figure[data-figure="${name}"]`)?.textContent ?? "";

describe("the risk penalty in the explanation", () => {
  it("shows fit, penalty and total as three figures, and a shrinking trend lowers the total", async () => {
    const root = await explainWith([["2026-11-14", 12], ["2026-11-28", 9], ["2026-12-12", 7]], 80);

    expect(figure(root, "fit")).toBe("Fit score80");
    expect(figure(root, "penalty")).toBe("Risk penalty10 %");
    expect(figure(root, "total")).toBe("Total score72");
    const signals = root.querySelector(".risk-signals")?.textContent ?? "";
    expect(signals).toContain("Growth of open positions");
    expect(signals).toContain("7 open positions, 4 weeks ago 12. The number is shrinking.");
    expect(signals).toContain("10 points");
    expect(root.querySelector(".risk-unknown")?.textContent).toBe("5 of 6 signals unknown");
  });

  it("states that the size is unknown and the class 50 to 250 is assumed, and shows the calculation on demand", async () => {
    const root = await explainWith([["2026-11-14", 12], ["2026-11-28", 9], ["2026-12-12", 7]], 80);

    expect(root.querySelector(".risk-size")?.textContent).toContain("The company size is unknown, so the weights for 50 to 250 employees are assumed.");
    const calculation = root.querySelector<HTMLDetailsElement>("details.risk-calculation");
    expect(calculation).not.toBeNull();
    expect(calculation?.open).toBe(false);
    expect(calculation?.querySelector("summary")?.textContent).toBe("How this is calculated");
    expect(calculation?.textContent).toContain("Total score = fit × (1 − risk penalty)");
    expect(calculation?.textContent).toContain("30 %");
  });

  it("leaves the total equal to the fit when there is no history, and counts every signal as unknown", async () => {
    const root = await explainWith([], 80);

    expect(figure(root, "fit")).toBe("Fit score80");
    expect(figure(root, "penalty")).toBe("Risk penalty0 %");
    expect(figure(root, "total")).toBe("Total score80");
    expect(root.querySelector(".risk-unknown")?.textContent).toBe("6 of 6 signals unknown");
  });

  it("adds no penalty for a growing board, but counts the signal as known", async () => {
    const root = await explainWith([["2026-11-14", 7], ["2026-11-28", 9], ["2026-12-12", 12]], 80);

    expect(figure(root, "total")).toBe("Total score80");
    expect(root.querySelector(".risk-unknown")?.textContent).toBe("5 of 6 signals unknown");
    expect(root.querySelector(".risk-signals")?.textContent).toContain("no penalty");
  });

  it("is available in German", async () => {
    const root = await explainWith([["2026-11-14", 12], ["2026-11-28", 9], ["2026-12-12", 7]], 80, de);

    expect(figure(root, "penalty")).toContain("10 %");
    expect(figure(root, "total")).toContain("72");
    expect(root.querySelector(".risk-unknown")?.textContent).toBe("5 von 6 Signalen unbekannt");
  });
});
