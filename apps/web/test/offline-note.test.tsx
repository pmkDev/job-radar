// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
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

const plugins = [fakeBoard("fakeboard", "Fake Board")];
const mounted: HTMLElement[] = [];

/** Sets what the browser reports about its connection. */
function setOnline(online: boolean): void {
  Object.defineProperty(navigator, "onLine", { value: online, configurable: true });
}

async function mount(messages: Messages = en): Promise<HTMLElement> {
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
  setOnline(true);
});

describe("the offline note", () => {
  it("is not shown while the browser is online", async () => {
    setOnline(true);
    const root = await mount();
    expect(note(root, en.layout.offline)).toBeUndefined();
  });

  it("is shown when the app starts offline", async () => {
    setOnline(false);
    const root = await mount();
    expect(note(root, en.layout.offline)).toBeDefined();
  });

  it("appears when the connection drops and goes when it returns", async () => {
    setOnline(true);
    const root = await mount();

    setOnline(false);
    await act(() => void window.dispatchEvent(new Event("offline")));
    await vi.waitFor(() => expect(note(root, en.layout.offline)).toBeDefined());

    setOnline(true);
    await act(() => void window.dispatchEvent(new Event("online")));
    await vi.waitFor(() => expect(note(root, en.layout.offline)).toBeUndefined());
  });

  it("is worded in German too", async () => {
    setOnline(false);
    const root = await mount(de);
    expect(note(root, de.layout.offline)).toBeDefined();
    expect(de.layout.offline).not.toBe(en.layout.offline);
  });
});
