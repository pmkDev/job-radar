import { jobSummary } from "@job-radar/core";

/**
 * The text of an invented snapshot file in the format `job-radar snapshot` writes: the date, the runner's sources and
 * jobs, and the credits. Two sources ran, one of them without CORS; the board's companies are invented.
 */
export function snapshotFileText(fetchedAt = "2026-12-06T09:00:00.000Z"): string {
  return JSON.stringify({
    fetchedAt,
    sources: [
      {
        source: "fakeboard",
        label: "Fake Board",
        kind: "board",
        state: "ok",
        jobs: 1,
        requests: 1,
        pages: { cache: 0, unchanged: 0, loaded: 1, old: 0 },
        bytes: 512,
        dropped: 0,
        errors: [],
      },
      {
        source: "closedagg",
        label: "Closed Aggregator",
        kind: "aggregator",
        state: "partial",
        jobs: 1,
        requests: 2,
        pages: { cache: 0, unchanged: 0, loaded: 1, old: 0 },
        bytes: 2048,
        dropped: 0,
        filtered: { region: 3 },
        errors: [{ target: "data", code: "NETWORK", message: "Closed Aggregator answered with HTTP 503" }],
      },
    ],
    jobs: [
      jobSummary({ source: "fakeboard", nativeId: "s1", company: "Acme Widgets", title: "Site Reliability Engineer", url: "https://fakeboard.invalid/acme/s1", locations: ["Berlin"], postedAt: "2026-12-01" }),
      jobSummary({ source: "closedagg", nativeId: "s2", company: "Globex", title: "Data Engineer", url: "https://closedagg.invalid/s2", locations: ["Vienna"], workModel: "Remote" }),
    ],
    credits: [{ id: "fakeboard", label: "Fake Board" }],
  });
}
