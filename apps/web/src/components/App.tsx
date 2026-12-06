import { findRegion, type RegionDefinition } from "@job-radar/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { effectiveFilters, filterJobs, filterOptions, type JobFilters } from "../job-filters.js";
import { sortJobs, toggleSort, type SortKey } from "../job-sort.js";
import type { RadarView } from "../radar.js";
import { DEFAULT_VIEW, loadViewSettings, saveViewSettings, type KeyValueStore, type ViewSettings } from "../view-settings.js";
import { FilterBar } from "./FilterBar.js";
import { JobTable } from "./JobTable.js";
import { SourceStatusList } from "./SourceStatusList.js";

/** The view stays on screen while it reloads and when a reload fails. */
type Phase =
  | { name: "loading"; view?: RadarView }
  | { name: "ready"; view: RadarView }
  | { name: "failed"; message: string; view?: RadarView };

interface AppProps {
  /** Loads what the radar shows, for the selected region (none for jobs anywhere); called on start, on every refresh and when the region changes. */
  load: (region: RegionDefinition | undefined) => Promise<RadarView>;
  messages: Messages;
  /** Where the filters and the sort order are kept between visits; without it they start from the defaults every time. */
  storage?: KeyValueStore | undefined;
  /** The clock for the posting age filter; defaults to `Date.now`. */
  now?: () => number;
}

/** The radar: a refresh button, the status of every source, the filters and the job table. */
export function App({ load, messages, storage, now = Date.now }: AppProps) {
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [settings, setSettings] = useState<ViewSettings>(() => loadViewSettings(storage));
  // Changes made before the next render build on each other instead of on the same old settings.
  const latest = useRef(settings);
  const changeSettings = (change: (current: ViewSettings) => ViewSettings) => {
    latest.current = change(latest.current);
    setSettings(latest.current);
    saveViewSettings(storage, latest.current);
  };

  // The selected region goes to the sources, so that those which filter by place ask for the region's jobs
  // instead of the first pages of every region. Reloads within the freshness window come from the cache.
  const region = findRegion(settings.filters.region);
  const requests = useRef(0);
  const refresh = useCallback(() => {
    const request = ++requests.current;
    const isCurrent = () => request === requests.current;
    setPhase(({ view }) => ({ name: "loading", ...(view ? { view } : {}) }));
    load(region).then(
      (view) => isCurrent() && setPhase({ name: "ready", view }),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        if (isCurrent()) setPhase(({ view }) => ({ name: "failed", message, ...(view ? { view } : {}) }));
      },
    );
  }, [load, region]);
  useEffect(refresh, [refresh]);

  const { view } = phase;
  const options = useMemo(() => filterOptions(view?.rows ?? []), [view]);
  const filters = effectiveFilters(settings.filters, options);
  const shown = view ? sortJobs(filterJobs(view.rows, filters, { now: now() }), settings.sort) : [];
  const changeFilters = (next: JobFilters) => changeSettings((current) => ({ ...current, filters: next }));
  return (
    <main class="radar">
      <header class="top">
        <h1>{messages.appTitle}</h1>
        <p class="summary" role="status">
          {phase.name === "loading" && messages.loading}
          {phase.name === "failed" && messages.loadFailed(phase.message)}
          {phase.name === "ready" &&
            (shown.length === phase.view.rows.length
              ? messages.jobCount(shown.length)
              : messages.jobCountOf(shown.length, phase.view.rows.length))}
        </p>
        <button type="button" onClick={refresh} disabled={phase.name === "loading"}>
          {messages.refresh}
        </button>
      </header>
      {view && <SourceStatusList sources={view.sources} messages={messages} />}
      {view && view.rows.length === 0 && <p class="empty">{messages.noJobs}</p>}
      {view && view.rows.length > 0 && (
        <>
          <FilterBar
            filters={filters}
            options={options}
            messages={messages}
            onChange={changeFilters}
            onReset={() => changeFilters(DEFAULT_VIEW.filters)}
          />
          {shown.length === 0 ? (
            <p class="empty">{messages.noJobsMatch}</p>
          ) : (
            <JobTable
              rows={shown}
              sort={settings.sort}
              messages={messages}
              onSort={(key: SortKey) => changeSettings((current) => ({ ...current, sort: toggleSort(current.sort, key) }))}
            />
          )}
        </>
      )}
    </main>
  );
}
