import { jobSummary, type SourcePlugin, type Transport, type TransportRequest } from "@job-radar/core";

/** An obviously invented key value. */
export const KEY = "placeholder-key-for-tests-0001";
export const OTHER_KEY = "placeholder-other-key-0002";

/**
 * An invented aggregator that needs a key: one request per search term to `https://<id>.invalid/jobs?q=<term>`
 * with the key in the `X-Api-Key` header. It is skipped without a key.
 */
export function keyedAggregator(id: string, label: string, extra: Partial<SourcePlugin> = {}): SourcePlugin {
  return {
    id,
    label,
    kind: "aggregator",
    site: `https://${id}.invalid`,
    format: "json",
    official: true,
    terms: { url: `https://${id}.invalid/terms` },
    credentials: [
      { id: "main", label: `${label} key`, envVar: `JOB_RADAR_${id.toUpperCase()}_API_KEY`, required: true, howToGetUrl: `https://${id}.invalid/key`, hint: `Where ${label} hands out keys.` },
    ],
    requests: ({ searchTerms = [], credentials }) =>
      (searchTerms.length > 0 ? searchTerms : ["any"]).map((term) => ({
        url: `https://${id}.invalid/jobs?q=${encodeURIComponent(term)}`,
        headers: { "X-Api-Key": credentials?.["main"] ?? "" },
        label: term,
      })),
    skip: ({ credentials }) => (credentials?.["main"] ? undefined : "No key"),
    parse: () => ({
      jobs: [jobSummary({ source: id, nativeId: "k1", company: "Acme Widgets", title: "Backend Engineer", url: `https://${id}.invalid/k1`, postedAt: "2026-12-01" })],
    }),
    ...extra,
  };
}

/** A transport that records every request and accepts only `accepted` as the key (HTTP 401 otherwise). */
export function keyedTransport(accepted: string = KEY) {
  const sent: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    sent.push(request);
    if (request.headers["X-Api-Key"] !== accepted) return { status: 401, text: "", headers: {}, bytes: 0 };
    const text = JSON.stringify({ ok: true });
    return { status: 200, text, headers: {}, bytes: text.length };
  };
  return { transport, sent };
}
