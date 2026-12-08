// @vitest-environment happy-dom
import { memoryCacheStore, type SourcePlugin } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RuntimeApp } from "../src/components/RuntimeApp.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { boardBody, fakeBoard } from "./support/fake-plugins.js";
import { KEY } from "./support/keyed-plugin.js";
import { memoryStorage } from "./support/memory-storage.js";

const starterCompanies = [{ system: "keyedboard", slug: "acme", name: "Acme Widgets" }];

/** An invented board that needs a key for its listing and for every full text. */
const keyedBoard: SourcePlugin = fakeBoard("keyedboard", "Keyed Board", {
  credentials: [{ id: "main", label: "Keyed Board key", envVar: "JOB_RADAR_KEYEDBOARD_API_KEY", required: true, howToGetUrl: "https://keyedboard.invalid/key", hint: "Where Keyed Board hands out keys." }],
  requests: ({ companies = [], credentials }) =>
    companies.map((company) => ({ url: `https://keyedboard.invalid/${company.slug}`, headers: { "X-Api-Key": credentials?.["main"] ?? "" }, label: company.slug, context: { company } })),
  descriptionRequest: (job, { credentials }) => ({ url: `https://keyedboard.invalid/text/${job.id.split(":")[1]}`, headers: { "X-Api-Key": credentials?.["main"] ?? "" }, label: job.id }),
  parseDescription: (body) => (typeof body === "object" && body !== null && "text" in body && typeof body.text === "string" ? body.text : undefined),
});

let container: HTMLElement | undefined;

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

function mount(fetch: typeof globalThis.fetch, keys: Record<string, string>): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true, sources: ["keyedboard"] }),
    [KEYS_STORAGE_KEY]: JSON.stringify(keys),
  });
  render(<RuntimeApp claude={undefined} storage={storage} plugins={[keyedBoard]} starterCompanies={starterCompanies} cacheStore={memoryCacheStore()} languages={["en"]} fetch={fetch} />, container);
  return container;
}

describe("the full text where the app runs live", () => {
  it("loads the text of a posting from a source that needs a key, with the key the user saved, and only once", async () => {
    const sent: { url: string; key: string | null }[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const key = new Headers(init?.headers).get("X-Api-Key");
      sent.push({ url, key });
      if (key !== KEY) return new Response("", { status: 401 });
      if (url.includes("/text/")) return new Response(JSON.stringify({ text: "What you will do\n• Build billing\nSee https://example.invalid/more" }), { status: 200 });
      return new Response(boardBody([{ id: "k1", title: "Billing Engineer" }]), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const root = mount(fetch, { JOB_RADAR_KEYEDBOARD_API_KEY: KEY });
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(1));

    act(() => root.querySelector<HTMLElement>("tbody tr")?.click());

    await vi.waitFor(() => expect(root.querySelector(".posting-text h3")?.textContent).toBe("What you will do"));
    expect([...root.querySelectorAll(".posting-text li")].map((item) => item.textContent)).toEqual(["Build billing"]);
    expect(sent.filter(({ url }) => url.includes("/text/"))).toEqual([{ url: "https://keyedboard.invalid/text/k1", key: KEY }]);

    const back = [...root.querySelectorAll("button")].find((item) => item.textContent?.includes("Back"));
    act(() => back?.click());
    act(() => root.querySelector<HTMLElement>("tbody tr")?.click());
    await vi.waitFor(() => expect(root.querySelector(".posting-text")).not.toBeNull());
    expect(sent.filter(({ url }) => url.includes("/text/"))).toHaveLength(1);
  });

  it("shows the failure, not an old text, when the source refuses the request", async () => {
    // The listing is open (the key is not needed to list), the full texts are refused.
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = new Headers(init?.headers).get("X-Api-Key");
      if (String(input).includes("/text/") && key !== "accepted") return new Response("", { status: 401 });
      return new Response(boardBody([{ id: "k1", title: "Billing Engineer" }]), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const root = mount(fetch, { JOB_RADAR_KEYEDBOARD_API_KEY: KEY });
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(1));

    act(() => root.querySelector<HTMLElement>("tbody tr")?.click());

    await vi.waitFor(() => expect(root.querySelector(".detail [role=alert]")?.textContent).toContain("The full text could not be loaded:"));
    expect(root.querySelector(".detail-card a.open-posting")).not.toBeNull();
  });
});
