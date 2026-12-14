// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { createAppUpdate, type AppUpdate, type UpdateContainer, type UpdateRegistration, type WorkerLike } from "../src/service-worker-update.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];
const mounted: HTMLElement[] = [];

/** A worker that records what the page posts to it and lets a test move it through its states. */
function fakeWorker(state = "installing") {
  const listeners: (() => void)[] = [];
  const posted: unknown[] = [];
  const worker: WorkerLike = { state, postMessage: (message) => void posted.push(message), addEventListener: (_type, listener) => void listeners.push(listener) };
  return { worker, posted, become: (next: string) => { worker.state = next; listeners.forEach((listener) => listener()); } };
}

/** A registration and the container of a page, with the events a browser fires. */
function fakeBrowser(options: { controlled?: boolean; waiting?: WorkerLike } = {}) {
  const found: (() => void)[] = [];
  const changed: (() => void)[] = [];
  const registration: UpdateRegistration & { installing: WorkerLike | null; waiting: WorkerLike | null } = {
    waiting: options.waiting ?? null,
    installing: null,
    addEventListener: (_type, listener) => void found.push(listener),
  };
  const container: UpdateContainer = { controller: options.controlled === false ? null : {}, addEventListener: (_type, listener) => void changed.push(listener) };
  return {
    registration,
    container,
    updateFound: (worker: WorkerLike) => { registration.installing = worker; found.forEach((listener) => listener()); },
    controllerChange: () => changed.forEach((listener) => listener()),
  };
}

async function mount(appUpdate: AppUpdate, messages: Messages = en): Promise<HTMLElement> {
  const container = document.createElement("div");
  mounted.push(container);
  document.body.append(container);
  render(
    <App
      load={async () => radarView(plugins, { jobs: [], sources: [] })}
      messages={messages}
      storage={memoryStorage({ [VIEW_STORAGE_KEY]: "{}", [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) })}
      markStore={memoryMarkStore()}
      plugins={plugins}
      appUpdate={appUpdate}
    />,
    container,
  );
  await vi.waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
  return container;
}

const note = (root: HTMLElement, text: string) => [...root.querySelectorAll("[role=status]")].find((item) => item.textContent?.includes(text));

afterEach(() => {
  for (const root of mounted.splice(0)) {
    render(null, root);
    root.remove();
  }
});

describe("the new version notice", () => {
  it("is not shown while no new version waits", async () => {
    const browser = fakeBrowser();
    const update = createAppUpdate(vi.fn());
    update.watch(browser.registration, browser.container);
    expect(note(await mount(update), en.layout.update.text)).toBeUndefined();
  });

  it("is shown when a new version waits at the start", async () => {
    const waiting = fakeWorker("installed");
    const browser = fakeBrowser({ waiting: waiting.worker });
    const update = createAppUpdate(vi.fn());
    update.watch(browser.registration, browser.container);
    expect(note(await mount(update), en.layout.update.text)).toBeDefined();
  });

  it("appears when a new version has been installed while the app is open", async () => {
    const browser = fakeBrowser();
    const update = createAppUpdate(vi.fn());
    update.watch(browser.registration, browser.container);
    const root = await mount(update);

    const next = fakeWorker();
    await act(() => browser.updateFound(next.worker));
    expect(note(root, en.layout.update.text)).toBeUndefined();
    await act(() => next.become("installed"));
    await vi.waitFor(() => expect(note(root, en.layout.update.text)).toBeDefined());
  });

  it("is not shown for the first worker of a first visit", async () => {
    const browser = fakeBrowser({ controlled: false });
    const update = createAppUpdate(vi.fn());
    update.watch(browser.registration, browser.container);
    const root = await mount(update);
    const first = fakeWorker();
    await act(() => browser.updateFound(first.worker));
    await act(() => first.become("installed"));
    expect(note(root, en.layout.update.text)).toBeUndefined();
  });

  it("does not reload by itself, even when the new worker takes over", async () => {
    const waiting = fakeWorker("installed");
    const browser = fakeBrowser({ waiting: waiting.worker });
    const reloadPage = vi.fn();
    const update = createAppUpdate(reloadPage);
    update.watch(browser.registration, browser.container);
    await mount(update);
    browser.controllerChange();
    expect(reloadPage).not.toHaveBeenCalled();
    expect(waiting.posted).toEqual([]);
  });

  it("tells the waiting worker to take over when reload is pressed, and reloads once it has", async () => {
    const waiting = fakeWorker("installed");
    const browser = fakeBrowser({ waiting: waiting.worker });
    const reloadPage = vi.fn();
    const update = createAppUpdate(reloadPage);
    update.watch(browser.registration, browser.container);
    const root = await mount(update);

    const button = note(root, en.layout.update.text)?.querySelector("button");
    expect(button?.textContent).toBe(en.layout.update.action);
    await act(() => void button?.click());
    expect(waiting.posted).toEqual([{ type: "skip-waiting" }]);
    expect(reloadPage).not.toHaveBeenCalled();

    browser.controllerChange();
    browser.controllerChange();
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it("is worded in German too", async () => {
    const waiting = fakeWorker("installed");
    const browser = fakeBrowser({ waiting: waiting.worker });
    const update = createAppUpdate(vi.fn());
    update.watch(browser.registration, browser.container);
    const root = await mount(update, de);
    expect(note(root, de.layout.update.text)).toBeDefined();
    expect(de.layout.update.text).not.toBe(en.layout.update.text);
    expect(de.layout.update.action).not.toBe(en.layout.update.action);
  });
});
