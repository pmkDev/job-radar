// @vitest-environment happy-dom
import { fakeAiProvider, generateStructured, memoryCacheStore, telemetrySinkOn, type AiCallRecord } from "@job-radar/core";
import { defaultPlugins } from "@job-radar/sources";
import { IDBFactory } from "fake-indexeddb";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withTelemetry } from "../src/ai-keys.js";
import { RuntimeApp } from "../src/components/RuntimeApp.js";
import { contentSecurityPolicy } from "../src/content-security-policy.js";
import { en } from "../src/i18n/en.js";
import { indexedDbTelemetryStore } from "../src/indexeddb-profile-store.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { boardBody, fakeBoard } from "./support/fake-plugins.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

const AI_KEY = "placeholder-ai-key";
const ANSWER = JSON.stringify({ content: [{ type: "text", text: '{"ok":true}' }], usage: { input_tokens: 10, output_tokens: 4 } });
const plugins = [fakeBoard("fakeboard", "Fake Board")];

let container: HTMLElement | undefined;

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

describe("telemetry in the app wiring", () => {
  it("leaves a record in the store when an AI key is tested, sends nothing but the provider's request and holds no content", async () => {
    const telemetryStore = indexedDbTelemetryStore(new IDBFactory());
    const requested: string[] = [];
    const fetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      requested.push(url);
      return new Response(url.startsWith("https://api.anthropic.com/") ? ANSWER : boardBody([{ id: "f1", title: "Fetched Engineer" }]), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    container = document.createElement("div");
    document.body.append(container);
    render(
      <RuntimeApp
        claude={undefined}
        storage={memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) })}
        plugins={plugins}
        starterCompanies={[{ system: "fakeboard", slug: "acme", name: "Acme Widgets" }]}
        cacheStore={memoryCacheStore()}
        languages={["en"]}
        fetch={fetch}
        telemetryStore={telemetryStore}
      />,
      container,
    );
    await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());

    const dialog = await openSettings(container, "ai");
    const field = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
    field.value = AI_KEY;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(field.value).toBe(AI_KEY));
    [...dialog.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === en.setup.dialog.ai.test)!.click();
    await vi.waitFor(() => expect(dialog.querySelector(".ai-test")?.textContent).toBe(en.setup.dialog.ai.testWorking));

    await vi.waitFor(async () => expect(await telemetryStore.count()).toBe(1));
    const [call] = await telemetryStore.list();
    expect(call).toMatchObject({ provider: "anthropic", operation: "structured", usage: { inputTokens: 10, outputTokens: 4 }, schemaFailures: 0, retries: 0, cacheHit: false });
    expect(JSON.stringify(call)).not.toContain(AI_KEY);
    expect(JSON.stringify(call)).not.toContain("Answer with");
    // No new network target: the only requests are the board listing and the provider's own.
    expect([...new Set(requested.map((url) => new URL(url).origin))].sort()).toEqual(["https://api.anthropic.com", "https://fakeboard.invalid"]);
  });

  it("leaves a record in the store for an AI call made through the provider factory with the fake provider", async () => {
    const telemetryStore = indexedDbTelemetryStore(new IDBFactory());
    const { sink, settled } = telemetrySinkOn(telemetryStore);
    const fake = fakeAiProvider({ structured: [{ text: '{"ok":true}', usage: { inputTokens: 20, outputTokens: 3 } }] });
    const factory = withTelemetry(() => fake.provider, sink);

    const provider = factory("anthropic", AI_KEY);
    await generateStructured(provider, { model: "fake-model", prompt: "Say ok to Acme Widgets.", schema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } } });
    await settled();

    const records: AiCallRecord[] = await telemetryStore.list();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ provider: "fake", operation: "structured", model: "fake-model", usage: { inputTokens: 20, outputTokens: 3 }, cacheHit: false });
    expect(JSON.stringify(records)).not.toMatch(/Acme Widgets|Say ok/);
  });

  it("keeps a failed call in the record and the call's own error", async () => {
    const telemetryStore = indexedDbTelemetryStore(new IDBFactory());
    const { sink, settled } = telemetrySinkOn(telemetryStore);
    const fake = fakeAiProvider({});

    const provider = withTelemetry(() => fake.provider, sink)("gemini", AI_KEY);
    await expect(generateStructured(provider, { model: "fake-model", prompt: "p", schema: { type: "object" } })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    await settled();

    await expect(telemetryStore.list()).resolves.toMatchObject([{ failure: "UNEXPECTED_RESPONSE" }]);
  });

  it("changes nothing in the page's security rules: the policy is built from sources, the proxy and the AI hosts only, and the telemetry modules call no network API", () => {
    const policy = contentSecurityPolicy({ plugins: defaultPlugins });
    expect(policy).not.toMatch(/telemetry/i);
    for (const file of ["../../../packages/core/src/telemetry-store.ts", "../src/indexeddb-telemetry.ts"]) {
      const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
      expect(source, file).not.toMatch(/\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|https?:\/\//);
    }
  });
});
