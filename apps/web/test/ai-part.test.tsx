// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiPart } from "../src/components/AiPart.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

function mount(messages: Messages, onMount: () => void = () => undefined): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  const Body = () => {
    onMount();
    return <p>Generated answer</p>;
  };
  act(() => render(<AiPart heading="Fit explanation" provider="Anthropic" model="model-x" messages={messages}><Body /></AiPart>, container!));
  return container;
}

describe("AiPart", () => {
  it("marks the part as AI and names the provider and model", () => {
    const root = mount(en);
    expect(root.querySelector(".ai-badge")?.textContent).toBe("AI");
    expect(root.querySelector("h3")?.textContent).toBe("Fit explanation");
    expect(root.querySelector("[data-part=ai-source]")?.textContent).toBe("Anthropic · model-x");
  });

  it("uses the German marker in the German interface", () => {
    expect(mount(de).querySelector(".ai-badge")?.textContent).toBe("KI");
  });

  it("collapses and expands the body without losing or recreating it", () => {
    const mounted = vi.fn();
    const root = mount(en, mounted);
    const toggle = root.querySelector<HTMLButtonElement>(".ai-toggle")!;
    const body = root.querySelector<HTMLElement>(".ai-part-body")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toBe("Expand");
    expect(body.hidden).toBe(true);
    expect(root.querySelector(".ai-part-body p")?.textContent).toBe("Generated answer");
    act(() => toggle.click());
    expect(body.hidden).toBe(false);
    expect(root.querySelector(".ai-part-body")).toBe(body);
  });

  it("keeps the body open and the toggle off while a status, question or error is showing", () => {
    container = document.createElement("div");
    document.body.append(container);
    const view = (forceOpen: boolean) => (
      <AiPart heading="Fit explanation" provider="Anthropic" model="model-x" forceOpen={forceOpen} messages={en}>
        <p role="status">Running</p>
      </AiPart>
    );
    act(() => render(view(false), container!));
    act(() => container!.querySelector<HTMLButtonElement>(".ai-toggle")!.click());
    expect(container.querySelector<HTMLElement>(".ai-part-body")!.hidden).toBe(true);
    act(() => render(view(true), container!));
    expect(container.querySelector<HTMLElement>(".ai-part-body")!.hidden).toBe(false);
    expect(container.querySelector<HTMLButtonElement>(".ai-toggle")!.disabled).toBe(true);
    act(() => render(view(false), container!));
    expect(container.querySelector<HTMLElement>(".ai-part-body")!.hidden).toBe(true);
  });

  it("shows no provider and model when no call is possible", () => {
    container = document.createElement("div");
    document.body.append(container);
    act(() => render(<AiPart heading="Employer research" messages={en}><p>No company</p></AiPart>, container!));
    expect(container.querySelector("[data-part=ai-source]")).toBeNull();
  });
});
