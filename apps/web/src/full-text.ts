import { JobRadarError, type JobSummary, type RankableJob } from "@job-radar/core";
import { loadJobText, type LoadRadarOptions, type RadarView } from "./radar.js";

/** Loads the full text of the posting with the given job id. */
export type TextLoader = (id: string) => Promise<string>;

interface KeptJob {
  job: JobSummary;
  /** The options of the load that returned the job, so that its text is loaded with the same sources, settings and credentials. */
  options: LoadRadarOptions;
  /** Which load returned the job; a later load replaces the entry of an earlier one. */
  order: number;
}

/**
 * Keeps the summary of every job a load returned, with the options of that load, so that the full text of a job can be
 * loaded by its id alone. The summaries (board and change stamp included) are not part of the table's rows. Owned by
 * whoever creates it: there is no state outside the returned object.
 */
export function jobTexts(): {
  load: (options: LoadRadarOptions, loadView: (options: LoadRadarOptions) => Promise<RadarView>) => Promise<RadarView>;
  text: TextLoader;
  /** The loader `rankJobs` takes (`fullText.load`): the same description loading and cache as `text`, asked by posting. */
  rankText: (job: RankableJob) => Promise<string>;
} {
  const kept = new Map<string, KeptJob>();
  let started = 0;
  const text: TextLoader = async (id) => {
    const entry = kept.get(id);
    if (!entry) throw new JobRadarError("POSTING_NOT_FOUND", `The radar has no posting ${id} to load a text for`);
    return loadJobText(entry.job, entry.options);
  };
  return {
    /** Runs `loadView` and keeps the jobs of its view; a load that finishes after a newer one has started does not replace newer entries. */
    async load(options, loadView) {
      const order = ++started;
      const view = await loadView(options);
      for (const [id, job] of view.summaries ?? []) {
        const known = kept.get(id);
        if (known === undefined || known.order <= order) kept.set(id, { job, options, order });
      }
      // Once the newest load is in, jobs it did not return are gone from the radar's view.
      if (order === started) for (const [id, { order: entryOrder }] of kept) if (entryOrder < order) kept.delete(id);
      return view;
    },
    text,
    rankText: (job) => text(job.id),
  };
}
