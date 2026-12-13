// @vitest-environment happy-dom
import { render } from "preact";
import { BROWSER_MODEL, JobRadarError } from "@job-radar/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { browserModel, type BrowserModel } from "../src/browser-embedder.js";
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
let container: HTMLElement | undefined;

async function mount(model: BrowserModel | undefined, messages: Messages = en): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
  render(
    <App load={async () => radarView(plugins, { jobs: [], sources: [] })} messages={messages} storage={storage} markStore={memoryMarkStore()} plugins={plugins} {...(model ? { browserModel: model } : {})} />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const panel = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('.ai-task[data-task="embedding"] .browser-model');
const button = (dialog: HTMLElement) => panel(dialog)?.querySelector<HTMLButtonElement>('button[data-action="download-model"]') ?? null;

/** A model with a download the test releases or fails by hand. */
function steppedModel() {
  let release: (() => void) | undefined;
  let fail: ((error: Error) => void) | undefined;
  let report: ((progress: { loadedBytes: number; totalBytes: number }) => void) | undefined;
  let attempts = 0;
  const model = browserModel({
    download: (onProgress) => {
      attempts++;
      report = onProgress;
      return new Promise((resolve, reject) => {
        release = () => resolve(new Map());
        fail = reject;
      });
    },
    createRuntime: async () => ({ embed: async (texts) => texts.map(() => [1]) }),
  });
  return { model, attempts: () => attempts, progress: (loaded: number, total: number) => report?.({ loadedBytes: loaded, totalBytes: total }), finish: () => release?.(), failWith: (error: Error) => fail?.(error) };
}

describe("the browser model on the AI tasks page", () => {
  it("offers the download on the embedding task, which runs in the browser by default, and says where the weights come from and that texts stay", async () => {
    const dialog = await openSettings(await mount(steppedModel().model), "aiTasks");
    expect(panel(dialog)?.textContent).toContain("huggingface.co");
    expect(panel(dialog)?.textContent).toContain("stay on this device");
    expect(button(dialog)?.textContent).toBe("Download the model");
    expect(dialog.querySelectorAll(".browser-model")).toHaveLength(1);
  });

  it("shows the progress of the download, then that the model is ready", async () => {
    const step = steppedModel();
    const dialog = await openSettings(await mount(step.model), "aiTasks");
    button(dialog)!.click();
    await vi.waitFor(() => expect(panel(dialog)?.getAttribute("data-state")).toBe("downloading"));
    step.progress(30_000_000, 120_000_000);
    await vi.waitFor(() => expect(panel(dialog)?.textContent).toContain("30 MB of 120 MB"));
    const bar = panel(dialog)!.querySelector("progress")!;
    expect(bar.max).toBe(120_000_000);
    expect(bar.value).toBe(30_000_000);
    expect(button(dialog)).toBeNull();
    step.finish();
    await vi.waitFor(() => expect(panel(dialog)?.getAttribute("data-state")).toBe("ready"));
    expect(panel(dialog)?.textContent).toContain("The model is ready");
  });

  it("shows why a download failed, does not switch the provider, and lets the user try again", async () => {
    const step = steppedModel();
    const dialog = await openSettings(await mount(step.model), "aiTasks");
    button(dialog)!.click();
    await vi.waitFor(() => expect(step.attempts()).toBe(1));
    step.failWith(new JobRadarError("NETWORK", "config.json of the browser model could not be downloaded from huggingface.co (HTTP 503)"));
    await vi.waitFor(() => expect(panel(dialog)?.getAttribute("data-state")).toBe("failed"));
    const alert = panel(dialog)!.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("HTTP 503");
    expect(alert?.textContent).toContain("Nothing was switched to another provider");
    expect(dialog.querySelector<HTMLSelectElement>('.ai-task[data-task="embedding"] select')?.value).toBe("browser");
    expect(button(dialog)?.textContent).toBe("Try again");
    button(dialog)!.click();
    await vi.waitFor(() => expect(step.attempts()).toBe(2));
  });

  it("downloads the pinned commit in the real page model and shows a failed download instead of a ready model", async () => {
    const offline = vi.fn(async (_input: RequestInfo | URL): Promise<Response> => {
      throw new TypeError("offline");
    });
    vi.stubGlobal("fetch", offline);
    try {
      const { pageBrowserModel } = await import("../src/browser-model-runtime.js");
      const dialog = await openSettings(await mount(pageBrowserModel()), "aiTasks");
      button(dialog)!.click();
      await vi.waitFor(() => expect(panel(dialog)?.getAttribute("data-state")).toBe("failed"));
      expect(String(offline.mock.calls[0]?.[0])).toContain(BROWSER_MODEL.revision);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("is in German in the German app, and absent where the page has no model", async () => {
    const dialog = await openSettings(await mount(steppedModel().model, de), "aiTasks", de);
    expect(button(dialog)?.textContent).toBe("Modell herunterladen");
    render(null, container!);
    container?.remove();
    const without = await openSettings(await mount(undefined), "aiTasks");
    expect(panel(without)).toBeNull();
  });
});
