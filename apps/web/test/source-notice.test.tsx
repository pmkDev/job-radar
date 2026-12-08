// @vitest-environment happy-dom
import { render } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import { SourceFooter } from "../src/components/SourceFooter.js";
import { SourceStatusList } from "../src/components/SourceStatusList.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import { sourceCredits } from "../src/source-credits.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { sourceLine } from "./support/radar-view.js";

const recruitee = fakeBoard("recruitee", "Recruitee");
const adzuna = fakeBoard("adzuna", "Adzuna");
const other = fakeBoard("fakeboard", "Fake Board");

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

describe("the notice that Recruitee ends", () => {
  it.each([
    [en, "Stops working on 10 Feb 2027"],
    [de, "Funktioniert ab dem 10.02.2027 nicht mehr"],
  ])("stands next to Recruitee in the footer, and only there, in each language", (messages, words) => {
    const root = mount(<SourceFooter credits={sourceCredits([recruitee, other])} messages={messages} />);
    expect(root.querySelector('li[data-source="recruitee"] .notice')?.textContent).toContain(words);
    expect(root.querySelector('li[data-source="fakeboard"] .notice')).toBeNull();
  });
});

describe("the note on Adzuna's free tier", () => {
  it.each([
    [en, "meant for evaluation"],
    [de, "für Tests gedacht"],
  ])("stands in the footer next to the terms link, in each language", (messages, words) => {
    const root = mount(<SourceFooter credits={sourceCredits([adzuna, other])} messages={messages} />);
    const item = root.querySelector('li[data-source="adzuna"]');
    expect(item?.querySelector(".notice")?.textContent).toContain(words);
    expect([...(item?.querySelectorAll("a") ?? [])].map((link) => link.textContent)).toContain(messages.footer.terms);
    expect(root.querySelector('li[data-source="fakeboard"] .notice')).toBeNull();
  });

  it("is not offered as the reason for a refused key", () => {
    const line = { ...sourceLine("adzuna", "error"), label: "Adzuna", errors: [{ target: "x", code: "UNAUTHORIZED" as const, message: "m" }] };
    const root = mount(<SourceStatusList sources={[line]} messages={en} selected={[]} onToggle={() => undefined} />);
    expect(root.textContent).toContain("Adzuna refused the request (HTTP 401)");
    expect(root.textContent).not.toContain("meant for evaluation");
  });
});

describe("a source that answers 401", () => {
  const line = {
    ...sourceLine("recruitee", "error"),
    label: "Recruitee",
    errors: [{ target: "recruitee", code: "UNAUTHORIZED" as const, message: "Recruitee answered with HTTP 401: it requires a token or key that is missing or not accepted" }],
  };

  it.each([
    [en, "Recruitee refused the request (HTTP 401)", "Stops working on 10 Feb 2027"],
    [de, "Recruitee hat die Anfrage abgelehnt (HTTP 401)", "Funktioniert ab dem 10.02.2027 nicht mehr"],
  ])("shows a clear failed state and the notice in each language", (messages, refused, notice) => {
    const root = mount(<SourceStatusList sources={[line]} messages={messages} selected={[]} onToggle={() => undefined} />);
    const item = root.querySelector('li[data-source="recruitee"]');
    expect(item?.getAttribute("data-state")).toBe("error");
    expect(item?.textContent).toContain(refused);
    expect(item?.textContent).toContain(notice);
  });

  it("shows no notice for a source without one, only the refusal", () => {
    const root = mount(<SourceStatusList sources={[{ ...line, source: "fakeboard", label: "Fake Board" }]} messages={en} selected={[]} onToggle={() => undefined} />);
    expect(root.textContent).toContain("Fake Board refused the request (HTTP 401)");
    expect(root.textContent).not.toContain("Stops working");
  });
});
