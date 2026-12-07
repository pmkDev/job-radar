import { JobRadarError } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { parseSnapshot, snapshotView } from "../src/snapshot.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { keyedAggregator } from "./support/keyed-plugin.js";
import { snapshotFileText } from "./support/snapshot-file.js";

const plugins = [fakeBoard("fakeboard", "Fake Board"), keyedAggregator("closedagg", "Closed Aggregator", { cors: false }), fakeBoard("quietboard", "Quiet Board")];

describe("snapshot files", () => {
  it("reads the jobs and sources of a snapshot the CLI wrote", () => {
    const snapshot = parseSnapshot(snapshotFileText());

    expect(snapshot.fetchedAt).toBe("2026-12-06T09:00:00.000Z");
    const view = snapshotView(plugins, snapshot);
    expect(view.rows.map(({ title, source }) => [title, source])).toEqual([
      ["Site Reliability Engineer", "Fake Board"],
      ["Data Engineer", "Closed Aggregator"],
    ]);
    // A source without CORS that the CLI ran shows its state; a source the snapshot did not run is off, not "not available in the browser".
    expect(view.sources.map(({ source, state }) => [source, state])).toEqual([
      ["fakeboard", "ok"],
      ["closedagg", "partial"],
      ["quietboard", "off"],
    ]);
    expect(view.sources[1]?.errors).toEqual([{ target: "data", code: "NETWORK", message: "Closed Aggregator answered with HTTP 503" }]);
    expect(view.sources[1]?.complete).toBe(false);
  });

  it.each([
    ["no JSON", "{"],
    ["no object", "[]"],
    ["no date", JSON.stringify({ sources: [], jobs: [] })],
    ["no job list", JSON.stringify({ fetchedAt: "2026-12-06T09:00:00Z", sources: [] })],
    ["a job without a title", JSON.stringify({ fetchedAt: "2026-12-06T09:00:00Z", sources: [], jobs: [{ id: "x:1", source: "x", company: "Acme", url: "https://x.invalid/1", locations: [], workModel: "remote", remote: true }] })],
    ["a source with an unknown state", snapshotFileText().replace('"state":"ok"', '"state":"great"')],
    ["an error with an unknown code", snapshotFileText().replace('"code":"NETWORK"', '"code":"OOPS"')],
    ["a page count that is no number", snapshotFileText().replace('"bytes":512', '"bytes":"512"')],
  ])("refuses a file with %s", (_case, text) => {
    expect(() => parseSnapshot(text)).toThrow(JobRadarError);
  });
});
