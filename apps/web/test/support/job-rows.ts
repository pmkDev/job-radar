import type { JobRow } from "../../src/radar.js";

/** An invented job row; fields not given are plain defaults. */
export function jobRow(fields: Partial<JobRow> & Pick<JobRow, "id" | "title">): JobRow {
  return {
    company: "Acme Widgets",
    locations: [],
    workModel: "unknown",
    remote: false,
    sourceId: "fakeboard",
    source: "Fake Board",
    ...fields,
  };
}

/** The clock of the filter and sort examples: 2026-12-06. */
export const NOW = Date.UTC(2026, 11, 6, 12);

/**
 * Five invented jobs. Region "dach-or-remote" admits 1, 2, 3 and 5; the American remote job 4 has a place
 * outside it and no date.
 */
export const jobs = {
  backend: jobRow({
    id: "1",
    title: "Backend Engineer",
    department: "Platform",
    team: "Billing",
    employmentType: "Full-time",
    locations: ["Berlin"],
    workModel: "hybrid",
    postedOn: "2026-11-30",
    compensation: "EUR 70,000 - 90,000",
  }),
  designer: jobRow({
    id: "2",
    title: "Product Designer",
    sourceId: "otherboard",
    source: "Other Board",
    department: "Design",
    employmentType: "Part-time",
    workModel: "remote",
    remote: true,
    postedOn: "2026-11-20",
  }),
  analyst: jobRow({
    id: "3",
    company: "Globex",
    title: "Data Analyst",
    department: "Analytics",
    employmentType: "Full-time",
    locations: ["Vienna"],
    workModel: "on-site",
    postedOn: "2026-09-01",
    compensation: "60k",
  }),
  frontend: jobRow({
    id: "4",
    company: "Globex",
    title: "Senior Frontend Developer",
    locations: ["Austin, TX"],
    workModel: "remote",
    remote: true,
  }),
  manager: jobRow({
    id: "5",
    company: "Initech",
    title: "Engineering Manager",
    sourceId: "otherboard",
    source: "Other Board",
    locations: ["Zürich"],
    workModel: "hybrid",
    postedOn: "2026-12-04",
  }),
};

export const allJobs = [jobs.backend, jobs.designer, jobs.analyst, jobs.frontend, jobs.manager];
