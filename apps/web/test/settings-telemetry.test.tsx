// @vitest-environment happy-dom
import { memoryTelemetryStore, parseTelemetryDataset, TELEMETRY_SCHEMA_VERSION, type AiCallRecord, type TelemetryStore } from "@job-radar/core";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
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
const NOW = Date.UTC(2026, 11, 12, 12);

/** Invented data only. */
const call = (fields: Partial<AiCallRecord> = {}): AiCallRecord => ({
  timestamp: "2026-11-10T08:00:00.000Z",
  provider: "anthropic",
  operation: "structured",
  model: "model-a",
  task: "reranking",
  promptVersion: "reranking@1",
  latencyMs: 100,
  usage: { inputTokens: 100, outputTokens: 10 },
  cost: { status: "estimated", usd: 0.5 },
  priceTableVersion: "test",
  schemaFailures: 0,
  retries: 0,
  cacheHit: false,
  ...fields,
});

/**
 * Five calls with hand-computed figures. November, reranking, Anthropic: 3 calls (one answered from a cache), $0.50 + $1.50,
 * one schema failure among the 2 sent calls, latencies 100 and 300 ms. December, explanation, Gemini: 2 calls, one of unknown
 * cost that failed (800 ms), one of $0.25 (400 ms).
 */
const SEEDED: AiCallRecord[] = [
  call(),
  call({ timestamp: "2026-11-12T08:00:00.000Z", latencyMs: 300, schemaFailures: 1, retries: 1, cost: { status: "estimated", usd: 1.5 } }),
  call({ timestamp: "2026-11-13T08:00:00.000Z", latencyMs: 0, cacheHit: true, cost: { status: "estimated", usd: 0 } }),
  call({ timestamp: "2026-12-02T08:00:00.000Z", task: "explanation", provider: "gemini", latencyMs: 800, cost: { status: "unknown" }, failure: "RATE_LIMITED" }),
  call({ timestamp: "2026-12-03T08:00:00.000Z", task: "explanation", provider: "gemini", latencyMs: 400, cost: { status: "estimated", usd: 0.25 } }),
];

let container: HTMLElement | undefined;

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

async function storeWith(records: readonly AiCallRecord[]): Promise<TelemetryStore> {
  const store = memoryTelemetryStore();
  for (const record of records) await store.save(record);
  return store;
}

async function open(telemetryStore: TelemetryStore | undefined, messages: Messages = en, saveFile?: (name: string, text: string) => void): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={messages}
      storage={memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) })}
      markStore={memoryMarkStore()}
      plugins={plugins}
      now={() => NOW}
      {...(telemetryStore ? { telemetryStore } : {})}
      {...(saveFile ? { saveFile } : {})}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return openSettings(container, "telemetry", messages);
}

const rowsOf = (dialog: HTMLElement, table: "cost" | "quality"): string[][] =>
  [...dialog.querySelectorAll(`table[data-table="${table}"] tbody tr`)].map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.textContent ?? ""));

describe("the telemetry section of the settings", () => {
  it("shows cost per month and task, error rate and latency per task and provider for a seeded store, and says that cost is an estimate that stays on the device", async () => {
    const dialog = await open(await storeWith(SEEDED));
    await vi.waitFor(() => expect(dialog.querySelector('table[data-table="cost"]')).not.toBeNull());

    expect(rowsOf(dialog, "cost")).toEqual([
      ["2026-12", "Explanation", "2", "at least $0.25 (1 call of unknown cost)"],
      ["2026-11", "Reranking", "3", "$2.00"],
    ]);
    expect(rowsOf(dialog, "quality")).toEqual([
      ["Reranking", "Anthropic", "3", "50% (1 of 2)", "200 ms", "300 ms", "33.3%"],
      ["Explanation", "Gemini", "2", "50% (1 of 2)", "600 ms", "800 ms", "0%"],
    ]);
    expect(dialog.querySelector(".telemetry-summary")?.textContent).toBe("5 calls recorded, estimated cost at least $2.25 (1 call of unknown cost), 20% answered from a cache.");
    const section = dialog.querySelector('[data-section="telemetry"]')?.textContent ?? "";
    expect(section).toContain("estimates");
    expect(section).toContain("Nothing is sent anywhere");
  });

  it("shows the same figures in German with German number formats and wording", async () => {
    const dialog = await open(await storeWith(SEEDED), de);
    await vi.waitFor(() => expect(dialog.querySelector('table[data-table="cost"]')).not.toBeNull());

    expect(rowsOf(dialog, "cost")).toEqual([
      ["2026-12", "Erklärung", "2", expect.stringMatching(/^mindestens 0,25\s\$ \(1 Aufruf mit unbekannten Kosten\)$/)],
      ["2026-11", "Neu sortieren", "3", expect.stringMatching(/^2,00\s\$$/)],
    ]);
    expect(rowsOf(dialog, "quality")[0]).toEqual(["Neu sortieren", "Anthropic", "3", expect.stringMatching(/^50\s%\s\(1 von 2\)$/), "200 ms", "300 ms", expect.stringMatching(/^33,3\s%$/)]);
    const section = dialog.querySelector('[data-section="telemetry"]')?.textContent ?? "";
    expect(section).toContain("Schätzungen");
    expect(section).toContain("Nichts wird irgendwohin gesendet");
    expect(dialog.querySelector("nav button[aria-current]")?.textContent).toBe("Telemetrie");
  });

  it("says that no call was recorded for an empty store, in English and in German, and offers no export to save", async () => {
    const english = await open(await storeWith([]));
    await vi.waitFor(() => expect(english.querySelector(".telemetry-empty")?.textContent).toBe(en.setup.dialog.telemetry.empty));
    expect(english.querySelector("table")).toBeNull();
    render(null, container!);
    container?.remove();

    const german = await open(await storeWith([]), de);
    await vi.waitFor(() => expect(german.querySelector(".telemetry-empty")?.textContent).toBe(de.setup.dialog.telemetry.empty));
    expect(german.querySelector("table")).toBeNull();
  });

  it("says so when the records cannot be read", async () => {
    const store = memoryTelemetryStore();
    store.list = async () => {
      throw new Error("The browser database is blocked");
    };
    const dialog = await open(store);
    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("The records could not be read: The browser database is blocked"));
  });

  it("is left out of the settings when the app has no telemetry store", async () => {
    container = document.createElement("div");
    document.body.append(container);
    render(
      <App load={async () => radarView(plugins, { jobs: [], sources: [] })} messages={en} storage={memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) })} markStore={memoryMarkStore()} plugins={plugins} />,
      container,
    );
    await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
    const dialog = await openSettings(container, "aiTasks");
    expect([...dialog.querySelectorAll("nav button")].map((button) => button.textContent)).not.toContain("Telemetry");
  });
});

describe("the telemetry export", () => {
  /** The fields a record may have; a prompt, an answer, a document or an error message is none of them. */
  const ALLOWED = ["cacheHit", "cost", "failure", "latencyMs", "model", "operation", "priceTableVersion", "promptVersion", "provider", "retries", "schemaFailures", "task", "timestamp", "usage"];

  it("saves exactly the stored records as JSON, with the schema version of the backup section and no content field", async () => {
    const store = await storeWith(SEEDED);
    const saved: { name: string; text: string }[] = [];
    const dialog = await open(store, en, (name, text) => void saved.push({ name, text }));
    const button = await vi.waitFor(() => {
      const found = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === en.setup.dialog.telemetry.export);
      expect(found?.disabled).toBe(false);
      return found!;
    });
    button.click();
    await vi.waitFor(() => expect(saved).toHaveLength(1));

    expect(saved[0]?.name).toBe("job-radar-telemetry-2026-12-12.json");
    const file: unknown = JSON.parse(saved[0]!.text);
    expect(file).toEqual({ schemaVersion: TELEMETRY_SCHEMA_VERSION, records: await store.list() });
    expect((file as { records: unknown[] }).records).toHaveLength(SEEDED.length);
    for (const record of (file as { records: object[] }).records) expect(Object.keys(record).filter((key) => !ALLOWED.includes(key))).toEqual([]);
    // It is a valid telemetry section of the backup, so it can be read back by the same checks.
    expect(parseTelemetryDataset(file).records).toEqual(await store.list());
    await vi.waitFor(() => expect(dialog.querySelector('[data-section="telemetry"] .notice')?.textContent).toBe("Saved job-radar-telemetry-2026-12-12.json with 5 records."));
  });

  it("does not offer the export on a page that cannot save files, and has it off for an empty store", async () => {
    const withoutFiles = await open(await storeWith(SEEDED));
    await vi.waitFor(() => expect(withoutFiles.querySelector("table")).not.toBeNull());
    expect([...withoutFiles.querySelectorAll("button")].some((button) => button.textContent === en.setup.dialog.telemetry.export)).toBe(false);
    render(null, container!);
    container?.remove();

    const saveFile = vi.fn();
    const empty = await open(await storeWith([]), en, saveFile);
    await vi.waitFor(() => expect(empty.querySelector(".telemetry-empty")).not.toBeNull());
    const button = [...empty.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === en.setup.dialog.telemetry.export)!;
    expect(button.disabled).toBe(true);
    expect(saveFile).not.toHaveBeenCalled();
  });

  it("reports a store that cannot be read and saves nothing", async () => {
    const store = await storeWith(SEEDED);
    const saveFile = vi.fn();
    const dialog = await open(store, en, saveFile);
    const button = await vi.waitFor(() => {
      const found = [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === en.setup.dialog.telemetry.export);
      expect(found?.disabled).toBe(false);
      return found!;
    });
    store.dataset = async () => {
      throw new Error("The browser database is blocked");
    };
    button.click();
    await vi.waitFor(() => expect(dialog.querySelector('[data-section="telemetry"] .problem[role="alert"]')?.textContent).toBe("Nothing was exported: The browser database is blocked"));
    expect(saveFile).not.toHaveBeenCalled();
  });
});
