import { describe, expect, it } from "vitest";
import { jobSummary, runSources, type JobFields, type SourcePlugin, type Transport } from "@job-radar/core";

type Listing = Omit<JobFields, "source" | "nativeId" | "url" | "company"> & { id: string; text?: string };

function plugin(id: string, overrides: Partial<SourcePlugin> = {}): SourcePlugin {
  return {
    id,
    label: id,
    kind: "board",
    site: `https://${id}.test`,
    format: "json",
    official: true,
    terms: { url: `https://${id}.test/terms` },
    credentials: [],
    requests: () => [{ url: `https://${id}.test/jobs`, label: id }],
    parse(body) {
      const { jobs } = body as { jobs: Listing[] };
      return { jobs: jobs.map(({ id: nativeId, text: _text, ...rest }) => jobSummary({ source: id, nativeId, company: "Acme Robotics", url: `https://${id}.test/${nativeId}`, ...rest })) };
    },
    ...overrides,
  };
}

const transport: Transport = async (request) => {
  const host = new URL(request.url).hostname.replace(/\.test$/, "");
  const jobs: Listing[] =
    host === "empty"
      ? []
      : [
          { id: "1", title: `Backend Engineer ${host}`, locations: ["Berlin"], postedAt: "2026-01-05", text: "Build services." },
          { id: "2", title: `Data Engineer ${host}`, text: "  " },
        ];
  const text = JSON.stringify({ jobs });
  return { status: 200, text, headers: {}, bytes: text.length };
};

describe("runSources data quality", () => {
  it("carries the shares per source, and measures the text of a source whose listing holds it", async () => {
    const listingText = plugin("inline", {
      parseDescription: (body, job) => (body as { jobs: Listing[] }).jobs.find(({ id }) => `inline:${id}` === job.id)?.text,
    });
    const onDemand = plugin("ondemand", {
      descriptionRequest: (job) => ({ url: `https://ondemand.test/${job.id}`, label: job.id }),
      parseDescription: () => "unused",
    });
    const result = await runSources([listingText, onDemand, plugin("empty")], { inline: {}, ondemand: {}, empty: {} }, transport);
    const quality = (id: string) => result.sources.find(({ source }) => source === id)?.quality;
    expect(quality("inline")).toEqual({ postings: 2, withoutLocation: 0.5, withoutDate: 0.5, withoutText: 0.5 });
    expect(quality("ondemand")).toEqual({ postings: 2, withoutLocation: 0.5, withoutDate: 0.5, withoutText: "not-measured" });
    expect(quality("empty")).toBeUndefined();
  });
});
