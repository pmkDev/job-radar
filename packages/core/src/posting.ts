export const WORK_MODELS = ["remote", "hybrid", "on-site", "unknown"] as const;

/** How a job is done: fully remote, partly remote, at the employer's site, or not said. */
export type WorkModel = (typeof WORK_MODELS)[number];

/** One open position as a source lists it, in the format every plugin returns. */
export interface JobSummary {
  /** `<source>:<native id>`, without slashes. */
  id: string;
  /** The id of the plugin that produced the job. */
  source: string;
  company: string;
  title: string;
  department?: string;
  team?: string;
  employmentType?: string;
  /** Every location the source names, first the main one; empty when it names none. */
  locations: string[];
  workModel: WorkModel;
  remote: boolean;
  /** `YYYY-MM-DD`. */
  postedOn?: string;
  /** The original posting URL, unchanged. */
  url: string;
  /** Salary as the source words it. */
  compensation?: string;
  /** The board (company slug or host) the job came from, for sources that need it to load full text. */
  board?: string;
  /** Changes when the source changes the posting. */
  changeStamp?: string;
}

/** A job summary plus the posting's full text. */
export interface JobPosting extends JobSummary {
  descriptionText: string;
}
