import { JobRadarError, jobSummary, type ParseContext, type SourcePlugin } from "@job-radar/core";

/** An invented job as the fake board lists it. */
export interface FakeJob {
  id: string;
  title: string;
  locations?: string[];
  workplace?: string;
  published?: string;
  department?: string;
  team?: string;
  employmentType?: string;
  compensation?: string;
}

/** The body the fake board answers with for one company. */
export function boardBody(jobs: FakeJob[]): string {
  return JSON.stringify({ jobs });
}

function isFakeJob(value: unknown): value is FakeJob {
  return typeof value === "object" && value !== null && "id" in value && "title" in value;
}

/**
 * A company board in the shape of a real plugin, with invented hosts: one request per company to
 * `https://<id>.invalid/<slug>`, which answers `{ jobs: FakeJob[] }`.
 */
export function fakeBoard(id: string, label: string, extra: Partial<SourcePlugin> = {}): SourcePlugin {
  return {
    id,
    label,
    kind: "board",
    site: `https://${id}.invalid`,
    format: "json",
    official: true,
    terms: { url: `https://${id}.invalid/terms` },
    credentials: [],
    requests: ({ companies = [] }) =>
      companies.map((company) => ({ url: `https://${id}.invalid/${company.slug}`, label: company.slug, context: { company } })),
    parse(body: unknown, context: ParseContext) {
      const list = typeof body === "object" && body !== null && "jobs" in body ? body.jobs : undefined;
      if (!Array.isArray(list)) throw new JobRadarError("UNEXPECTED_RESPONSE", "no jobs list");
      const company = context.company?.name ?? context.company?.slug ?? "";
      return {
        jobs: list.filter(isFakeJob).map((job) =>
          jobSummary({
            source: id,
            nativeId: job.id,
            company,
            title: job.title,
            url: `https://${id}.invalid/${context.company?.slug ?? ""}/${job.id}`,
            locations: job.locations,
            workModel: job.workplace,
            postedAt: job.published,
            department: job.department,
            team: job.team,
            employmentType: job.employmentType,
            compensation: job.compensation,
          }),
        ),
      };
    },
    ...extra,
  };
}
