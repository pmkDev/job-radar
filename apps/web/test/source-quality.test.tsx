// @vitest-environment happy-dom
import { render } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import { SourceStatusList } from "../src/components/SourceStatusList.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import { sourceLine } from "./support/radar-view.js";

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
});

function mount(node: preact.VNode): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  render(node, container);
  return container;
}

const gaps = { ...sourceLine("gaps", "ok"), jobs: 4, quality: { postings: 4, withoutLocation: 0.25, withoutDate: 0.5, withoutText: 0.75 } };
const clean = { ...sourceLine("clean", "ok"), jobs: 2, quality: { postings: 2, withoutLocation: 0, withoutDate: 0, withoutText: 0 } };
const lazy = { ...sourceLine("lazy", "ok"), jobs: 3, quality: { postings: 3, withoutLocation: 1 / 3, withoutDate: 0, withoutText: "not-measured" as const } };

describe("data quality in the source status", () => {
  const sources = [gaps, clean, lazy, sourceLine("none", "ok")];
  const textOf = (root: HTMLElement, source: string) => root.querySelector(`li[data-source="${source}"] .sr-only`)?.textContent;

  it("shows the three shares in English, as tooltip and screen-reader text", () => {
    const root = mount(<SourceStatusList sources={sources} messages={en} selected={[]} onToggle={() => {}} />);
    expect(textOf(root, "gaps")).toContain("25% without location · 50% without date · 75% without text");
    expect(root.querySelector('li[data-source="gaps"]')?.getAttribute("title")).toContain("75% without text");
    expect(textOf(root, "clean")).toContain("0% without location · 0% without date · 0% without text");
  });

  it("says that the text is not measured instead of 100% missing", () => {
    const root = mount(<SourceStatusList sources={sources} messages={en} selected={[]} onToggle={() => {}} />);
    expect(textOf(root, "lazy")).toContain("33% without location · 0% without date · text: not measured");
    expect(textOf(root, "lazy")).not.toContain("without text");
  });

  it("shows the shares in German", () => {
    const root = mount(<SourceStatusList sources={sources} messages={de} selected={[]} onToggle={() => {}} />);
    expect(textOf(root, "gaps")).toContain("25 % ohne Ort · 50 % ohne Datum · 75 % ohne Text");
    expect(textOf(root, "lazy")).toContain("Text: nicht gemessen");
  });

  it("shows no shares for a source without them", () => {
    const root = mount(<SourceStatusList sources={sources} messages={en} selected={[]} onToggle={() => {}} />);
    expect(textOf(root, "none")).not.toContain("without");
  });
});
