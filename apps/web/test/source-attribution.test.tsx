// @vitest-environment happy-dom
import { jobSummary, type RunResult, type SourcePlugin } from "@job-radar/core";
import { defaultPlugins } from "@job-radar/sources";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { en } from "../src/i18n/en.js";
import { radarView } from "../src/radar.js";
import { sourceCredits } from "../src/source-credits.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

/** An invented aggregator that asks to be named and linked. */
const aggregator: SourcePlugin = fakeBoard("fakeagg", "Fake Aggregator", {
  kind: "aggregator",
  terms: { url: "https://fakeagg.invalid/terms", attribution: { text: "Jobs from Fake Aggregator", url: "https://fakeagg.invalid/credit" } },
});
const board = fakeBoard("fakeboard", "Fake Board");
const unsafe = fakeBoard("unsafe", "Unsafe", { kind: "aggregator", site: "javascript:alert(1)", terms: { url: "data:text/html,x", attribution: { text: "Unsafe", url: "javascript:alert(1)" } } });

const result: RunResult = {
  jobs: [
    jobSummary({ source: "fakeagg", nativeId: "1", company: "Acme Widgets", title: "Backend Engineer", url: "https://elsewhere.invalid/apply?utm=x&b=2#top" }),
    jobSummary({ source: "fakeboard", nativeId: "2", company: "Globex", title: "Data Analyst", url: "https://fakeboard.invalid/globex/2" }),
  ],
  sources: [],
};

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
});

function mount(plugins: readonly SourcePlugin[]): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) });
  render(
    <App load={async () => radarView(plugins, result)} messages={en} storage={storage} markStore={memoryMarkStore()} credits={sourceCredits(plugins)} />,
    container,
  );
  return container;
}

describe("source links in the job table", () => {
  it("links an aggregator to its site, a board stays plain text, and every posting link is the original URL", async () => {
    const root = mount([aggregator, board]);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));

    const rows = [...root.querySelectorAll("tbody tr")];
    const aggregatorRow = rows.find((row) => row.textContent?.includes("Backend Engineer"));
    const boardRow = rows.find((row) => row.textContent?.includes("Data Analyst"));
    const sourceCell = (row: Element | undefined) => row?.querySelectorAll("td")[6];
    expect(sourceCell(aggregatorRow)?.querySelector("a")?.getAttribute("href")).toBe("https://fakeagg.invalid");
    const via = aggregatorRow?.querySelector(".via");
    expect(via?.textContent).toBe("via Fake Aggregator");
    expect(via?.querySelector("a")?.getAttribute("href")).toBe("https://fakeagg.invalid");
    expect(boardRow?.querySelector(".via")).toBeNull();
    expect(sourceCell(aggregatorRow)?.textContent).toBe("Fake Aggregator");
    expect(sourceCell(boardRow)?.querySelector("a")).toBeNull();
    expect(sourceCell(boardRow)?.textContent).toBe("Fake Board");
    expect(aggregatorRow?.querySelectorAll("td")[7]?.querySelector("a")?.getAttribute("href")).toBe("https://elsewhere.invalid/apply?utm=x&b=2#top");
  });

  it("does not link a source whose site is no web address", async () => {
    const root = mount([unsafe]);
    await vi.waitFor(() => expect(root.querySelector(".credits")).not.toBeNull());
    expect(root.querySelector(".credits a")).toBeNull();
    expect(root.querySelector(".credits")?.textContent).toContain("Unsafe");
  });
});

describe("source footer", () => {
  it("names and links every source from its plugin's declaration", async () => {
    const root = mount([aggregator, board]);
    await vi.waitFor(() => expect(root.querySelector(".credits")).not.toBeNull());

    const items = [...root.querySelectorAll(".credits li")];
    expect(items.map((item) => item.getAttribute("data-source"))).toEqual(["fakeagg", "fakeboard"]);
    const [aggregatorItem, boardItem] = items.map((item) => [...item.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")]));
    expect(aggregatorItem).toEqual([
      ["Jobs from Fake Aggregator", "https://fakeagg.invalid/credit"],
      ["Terms", "https://fakeagg.invalid/terms"],
    ]);
    expect(boardItem).toEqual([
      ["Fake Board", "https://fakeboard.invalid"],
      ["Terms", "https://fakeboard.invalid/terms"],
    ]);
    expect(items[1]?.textContent).not.toContain("not yet checked");
  });

  it("lists every real source with its declared terms and attribution, and marks the documented unchecked terms", async () => {
    const root = mount(defaultPlugins);
    await vi.waitFor(() => expect(root.querySelector(".credits")).not.toBeNull());

    const items = [...root.querySelectorAll(".credits li")];
    expect(items).toHaveLength(defaultPlugins.length);
    for (const plugin of defaultPlugins) {
      const item = root.querySelector(`.credits li[data-source="${plugin.id}"]`);
      const hrefs = [...(item?.querySelectorAll("a") ?? [])].map((link) => link.getAttribute("href"));
      expect(hrefs, plugin.id).toContain(plugin.terms.url);
      expect(hrefs, plugin.id).toContain(plugin.terms.attribution?.url ?? plugin.site);
      if (plugin.terms.attribution) expect(item?.textContent, plugin.id).toContain(plugin.terms.attribution.text);
    }
    const text = (id: string) => root.querySelector(`.credits li[data-source="${id}"]`)?.textContent ?? "";
    for (const id of ["ashby", "greenhouse", "lever", "personio", "workable"]) expect(text(id), id).toContain("terms not yet checked");
    expect(text("ba")).toContain("terms not yet checked");
    expect(text("smartrecruiters")).toContain("terms not checked in detail");
    expect(text("recruitee")).toContain("terms not checked in detail");
    for (const id of ["arbeitnow", "jobicy", "himalayas", "remotive"]) expect(text(id), id).not.toContain("not ");
  });
});

describe("radarView source links", () => {
  it("gives only aggregator rows a source link, and leaves the posting URL unchanged", () => {
    const { rows } = radarView([aggregator, board], result);
    expect(rows.map(({ sourceId, sourceUrl }) => [sourceId, sourceUrl])).toEqual([
      ["fakeagg", "https://fakeagg.invalid"],
      ["fakeboard", undefined],
    ]);
    expect(rows[0]?.url).toBe("https://elsewhere.invalid/apply?utm=x&b=2#top");
  });
});
