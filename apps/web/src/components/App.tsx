import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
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
  /** Loads what the radar shows; called on start and on every refresh. */
  load: () => Promise<RadarView>;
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
  const changeSettings = (next: ViewSettings) => {
    setSettings(next);
    saveViewSettings(storage, next);
  };
  const refresh = useCallback(() => {
    setPhase(({ view }) => ({ name: "loading", ...(view ? { view } : {}) }));
    load().then(
      (view) => setPhase({ name: "ready", view }),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        setPhase(({ view }) => ({ name: "failed", message, ...(view ? { view } : {}) }));
      },
    );
  }, [load]);
  useEffect(refresh, [refresh]);

  const { view } = phase;
  const options = useMemo(() => filterOptions(view?.rows ?? []), [view]);
  const filters = effectiveFilters(settings.filters, options);
  const shown = view ? sortJobs(filterJobs(view.rows, filters, { now: now() }), settings.sort) : [];
  const changeFilters = (next: JobFilters) => changeSettings({ ...settings, filters: next });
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
              onSort={(key: SortKey) => changeSettings({ ...settings, sort: toggleSort(settings.sort, key) })}
            />
          )}
        </>
      )}
    </main>
  );
}
