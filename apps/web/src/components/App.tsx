import { findRegion, type FindResult, type RegionDefinition, type SourcePlugin } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { addCompany, exportCompanies, importCompanies, removeCompany } from "../company-list.js";
import { loadCompanies, saveCompanies } from "../company-store.js";
import type { Messages } from "../i18n/en.js";
import type { LanguageSwitch } from "../i18n/language.js";
import { effectiveFilters, filterJobs, filterOptions, type JobFilters } from "../job-filters.js";
import { sortJobs, toggleSort, type SortKey } from "../job-sort.js";
import { postingsInView, refinePostings, type MarkView, type Posting } from "../mark-views.js";
import type { KeyTester } from "../key-tester.js";
import type { MarkStore } from "../marks-store.js";
import { markOf, markPosting, NO_MARKS, refreshPostings, setAppliedOn, today, unmarkPosting, type MarkKind, type Marks } from "../marks.js";
import type { RadarView, Reach } from "../radar.js";
import type { SourceCredit } from "../source-credits.js";
import type { RunSettings } from "../radar-settings.js";
import { DEFAULT_VIEW, loadViewSettings, saveViewSettings, type KeyValueStore, type ViewSettings } from "../view-settings.js";
import { CompanyPanel } from "./CompanyPanel.js";
import { FilterBar } from "./FilterBar.js";
import { JobTable } from "./JobTable.js";
import { MarkViewBar } from "./MarkViewBar.js";
import { SourceFooter } from "./SourceFooter.js";
import { SetupPanels } from "./SetupPanels.js";
import { SourceStatusList } from "./SourceStatusList.js";
import { useSetup } from "./use-setup.js";
import { MARK_VIEWS } from "../mark-views.js";
import { activeFilters } from "../job-filters.js";
import { DEFAULT_VARIANT, sameCompany, useParam, type LayoutProps } from "../prototype/parts.js";
import { VariantA, VariantB, VariantC, VariantD } from "../prototype/variants.js";

// PROTOTYPE (throwaway): the layouts switched by ?variant=; dev builds only.
const PROTOTYPE_LAYOUTS = { A: VariantA, B: VariantB, C: VariantC, D: VariantD } as const;

/** The view stays on screen while it reloads and when a reload fails. */
type Phase =
  | { name: "loading"; view?: RadarView }
  | { name: "ready"; view: RadarView }
  | { name: "failed"; message: string; view?: RadarView };

interface AppProps {
  /** Loads what the radar shows, for the selected region (none for jobs anywhere), the user's companies and, with `plugins`, the user's run settings; called on start, on every refresh and when any of them change. */
  load: (region: RegionDefinition | undefined, companies: readonly CompanyEntry[], run?: RunSettings) => Promise<RadarView>;
  messages: Messages;
  /** The switch shown in the settings; without it the settings have no language control. */
  language?: LanguageSwitch | undefined;
  /** Where the filters and the sort order are kept between visits; without it they start from the defaults every time. */
  storage?: KeyValueStore | undefined;
  /** Where the marks are kept between visits. */
  markStore: MarkStore;
  /** The companies of a user who has no list of their own yet. */
  starterCompanies?: readonly CompanyEntry[];
  /** Board system ids to their display names, for the company list. */
  systems?: ReadonlyMap<string, string>;
  /** Looks for boards by company name, slug or board URL; without it the companies cannot be searched. */
  find?: (query: string) => Promise<FindResult>;
  /** Offers `text` to the user as a file called `name`. */
  saveFile?: (name: string, text: string) => void;
  /** The sources named and linked in the footer, from the plugins' declarations. */
  credits?: readonly SourceCredit[];
  /** The sources the app knows. With them the app has the setup assistant (on the first start) and the settings. */
  plugins?: readonly SourcePlugin[];
  /** Sends the test request of a key in the setup; without it keys are saved untested. */
  testKey?: KeyTester;
  /** The clock for the posting age filter and the application date; defaults to `Date.now`. */
  now?: () => number;
  /** Which sources the app's transport can call (`browser`: only those with CORS); defaults to `browser`. */
  reach?: Reach;
  /** Shown under the header, for example the snapshot controls. */
  banner?: ComponentChildren;
  /** PROTOTYPE: loads a posting's full text by row id; without it the detail view shows no text. */
  loadText?: (id: string) => Promise<string>;
}

const untested: KeyTester = async () => ({ result: "unverified" });

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The radar: a refresh button, the status of every source, the lists of postings, the filters and the job table. */
export function App({ load, messages, language, storage, markStore, starterCompanies = [], systems = new Map(), find, saveFile, plugins, testKey = untested, credits = [], now = Date.now, reach = "browser", banner, loadText }: AppProps) {
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [settings, setSettings] = useState<ViewSettings>(() => loadViewSettings(storage));
  // Changes made before the next render build on each other instead of on the same old settings.
  const latest = useRef(settings);
  const changeSettings = (change: (current: ViewSettings) => ViewSettings) => {
    latest.current = change(latest.current);
    setSettings(latest.current);
    saveViewSettings(storage, latest.current);
  };

  // The company list is the user's own once they change it; until then it is the starter list. A stored list that cannot
  // be read is never replaced: the starter list is shown and changes are not saved.
  const [stored] = useState(() => loadCompanies(storage));
  const [companies, setCompanies] = useState<readonly CompanyEntry[]>(() => stored.list ?? starterCompanies);
  const latestCompanies = useRef(companies);
  const [companiesOpen, setCompaniesOpen] = useState(false);
  // A notice keeps how to word itself, not the words: after a language switch it is worded in the new language.
  const [companyNotice, setCompanyNotice] = useState<{ kind: "info" | "problem"; text: (texts: Messages) => string } | undefined>(
    stored.problem === undefined ? undefined : { kind: "problem", text: (t) => t.companies.unreadable(stored.problem ?? "") },
  );
  const changeCompanies = (change: (current: readonly CompanyEntry[]) => readonly CompanyEntry[]) => {
    const next = change(latestCompanies.current);
    if (next === latestCompanies.current) return;
    latestCompanies.current = next;
    setCompanies(next);
    if (stored.problem !== undefined) return;
    try {
      saveCompanies(storage, next);
      setCompanyNotice(undefined);
    } catch (error) {
      setCompanyNotice({ kind: "problem", text: (t) => t.companies.notSaved(messageOf(error)) });
    }
  };
  const addFoundCompany = (entry: CompanyEntry) => {
    try {
      changeCompanies((current) => addCompany(current, entry));
    } catch (error) {
      setCompanyNotice({ kind: "problem", text: () => messageOf(error) });
    }
  };
  const importFile = (text: string) => {
    try {
      const { list, added, skipped } = importCompanies(latestCompanies.current, text);
      changeCompanies(() => list);
      setCompanyNotice(
        stored.problem === undefined
          ? { kind: "info", text: (t) => t.companies.imported(added, skipped) }
          : { kind: "problem", text: (t) => t.companies.importNotSaved(added) },
      );
    } catch (error) {
      setCompanyNotice({ kind: "problem", text: (t) => t.companies.importFailed(messageOf(error)) });
    }
  };

  // The settings, the keys and the setup assistant. `setup.run` is undefined without `plugins`.
  const setup = useSetup({ plugins, storage, messages, roles: settings.filters.roles, saveFile, reach });
  const importCompaniesForSetup = (text: string) => {
    const result = importCompanies(latestCompanies.current, text);
    changeCompanies(() => result.list);
    return result;
  };

  // Problems keep their reason, not the words: the message is worded at render time, in the current language.
  // The marks stay unset until they are read. Marks that cannot be read are never replaced: the list works without them.
  const [marks, setMarks] = useState<Marks | undefined>();
  const [unreadable, setUnreadable] = useState<string | undefined>();
  const [saveProblem, setSaveProblem] = useState<string | undefined>();
  const canMark = marks !== undefined && unreadable === undefined;
  const latestMarks = useRef<Marks>(NO_MARKS);
  const saving = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    markStore.load().then(
      (loaded) => {
        latestMarks.current = loaded;
        setMarks(loaded);
      },
      (error: unknown) => {
        setUnreadable(messageOf(error));
        setMarks(NO_MARKS);
      },
    );
  }, [markStore]);
  /**
   * Applies `change` to the marks on screen at once and to the stored marks when it saves, so that marks another tab
   * saved in the meantime are kept. A change must therefore mean the same on both: set or remove a mark, never toggle.
   */
  const changeMarks = (change: (current: Marks) => Marks) => {
    const next = change(latestMarks.current);
    if (next === latestMarks.current) return;
    latestMarks.current = next;
    setMarks(next);
    // Saves run one after the other, so that an older state never replaces a newer one.
    saving.current = saving.current
      .then(async () => markStore.save(change(await markStore.load())))
      .then(
        () => setSaveProblem(undefined),
        (error: unknown) => setSaveProblem(messageOf(error)),
      );
  };
  const toggle = ({ row }: Posting, kind: MarkKind) => {
    const day = today(now());
    const removing = markOf(latestMarks.current, row.id)?.kind === kind;
    changeMarks((current) => (removing ? unmarkPosting(current, row.id) : markPosting(current, row, kind, day)));
  };

  // The selected region goes to the sources, so that those which filter by place ask for the region's jobs
  // instead of the first pages of every region. Reloads within the freshness window come from the cache.
  const region = findRegion(settings.filters.region);
  const requests = useRef(0);
  const refresh = useCallback(() => {
    const request = ++requests.current;
    const isCurrent = () => request === requests.current;
    setPhase(({ view }) => ({ name: "loading", ...(view ? { view } : {}) }));
    load(region, companies, setup.run).then(
      (view) => isCurrent() && setPhase({ name: "ready", view }),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        if (isCurrent()) setPhase(({ view }) => ({ name: "failed", message, ...(view ? { view } : {}) }));
      },
    );
  }, [load, region, companies, setup.run]);
  useEffect(refresh, [refresh]);

  const { view } = phase;
  // A marked posting keeps a copy of what the source advertised; a new load brings the copies up to date.
  useEffect(() => {
    if (view && canMark) changeMarks((current) => refreshPostings(current, view.rows));
  }, [view, canMark]);

  const known = view && marks ? { view, marks } : undefined;
  const everything = useMemo(() => (known ? postingsInView(known.view, known.marks, "all") : []), [view, marks]);
  const options = useMemo(() => filterOptions(everything.map(({ row }) => row)), [everything]);
  const filters = effectiveFilters(settings.filters, options);
  const listed = known ? postingsInView(known.view, known.marks, settings.markView) : [];
  const shown = refinePostings(listed, (rows) => sortJobs(filterJobs(rows, filters, { now: now() }), settings.sort, messages.locale));
  const changeFilters = (next: JobFilters) => changeSettings((current) => ({ ...current, filters: next }));

  // PROTOTYPE (throwaway): the same state, rendered by the layout chosen with ?variant=.
  const variant = useParam("variant", DEFAULT_VARIANT);
  // PROTOTYPE: several sources at once (the real filter holds one); kept for this visit only.
  const [sourceSet, setSourceSet] = useState<readonly string[]>([]);
  // PROTOTYPE: a company filter (the real filters have none), set from the detail view's breadcrumb.
  const [companyFilter, setCompanyFilter] = useState<string | undefined>();
  const Layout = import.meta.env.DEV ? PROTOTYPE_LAYOUTS[variant as keyof typeof PROTOTYPE_LAYOUTS] : undefined;
  if (Layout) {
    const protoShown = shown.filter(
      ({ row }) => (sourceSet.length === 0 || sourceSet.includes(row.sourceId)) && (companyFilter === undefined || sameCompany(row.company, companyFilter)),
    );
    // Every company with jobs in this load, most jobs first, for the company search.
    const companyCounts = new Map<string, number>();
    for (const { row } of everything) companyCounts.set(row.company, (companyCounts.get(row.company) ?? 0) + 1);
    const companyNames = [...companyCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    // Picking a single source in the dropdown replaces the multiple choice.
    const protoChangeFilters = (next: JobFilters) => {
      if (next.source !== "" && next.source !== filters.source) setSourceSet([]);
      changeFilters(next);
    };
    const toggleSource = (id: string) => {
      const base = filters.source === "" ? sourceSet : [...new Set([...sourceSet, filters.source])];
      setSourceSet(base.includes(id) ? base.filter((source) => source !== id) : [...base, id]);
      if (filters.source !== "") changeFilters({ ...filters, source: "" });
    };
    const counts = Object.fromEntries(MARK_VIEWS.map((markView) => [markView, known ? postingsInView(known.view, known.marks, markView).length : 0])) as LayoutProps["counts"];
    const marking = canMark
      ? { onToggle: toggle, onAppliedOn: (id: string, date: string) => changeMarks((current) => setAppliedOn(current, id, date)) }
      : undefined;
    const onSort = (key: SortKey) => changeSettings((current) => ({ ...current, sort: toggleSort(current.sort, key) }));
    const layoutProps: LayoutProps = {
      messages,
      phase: { name: phase.name, ...(phase.name === "failed" ? { message: phase.message } : {}) },
      refresh,
      sources: view?.sources,
      known: known !== undefined,
      total: everything.length,
      shown: protoShown,
      listed: listed.length,
      sourceSet,
      toggleSource,
      companyFilter,
      setCompanyFilter,
      companyNames,
      findBoards: find,
      addCompany: addFoundCompany,
      companyEntries: companies,
      settingsApi: plugins ? { setup, plugins, language, reach } : undefined,
      loadText,
      counts,
      markView: settings.markView,
      onSelectView: (markView: MarkView) => changeSettings((current) => ({ ...current, markView })),
      filters,
      options,
      changeFilters: protoChangeFilters,
      resetFilters: () => {
        setSourceSet([]);
        setCompanyFilter(undefined);
        changeFilters(DEFAULT_VIEW.filters);
      },
      activeFilterCount: activeFilters(filters).length + (sourceSet.length > 0 ? 1 : 0) + (companyFilter === undefined ? 0 : 1),
      sort: settings.sort,
      onSort,
      marking,
      companyCount: companies.length,
      companiesOpen,
      toggleCompanies: () => setCompaniesOpen((open) => !open),
      setupView: plugins ? setup.view : undefined,
      toggleSettings: plugins ? setup.toggleSettings : undefined,
      closeSettings: plugins ? setup.close : undefined,
      slots: {
        filterBar: (
          <FilterBar
            filters={filters}
            options={options}
            messages={messages}
            onChange={protoChangeFilters}
            onReset={() => {
              setSourceSet([]);
              setCompanyFilter(undefined);
              changeFilters(DEFAULT_VIEW.filters);
            }}
          />
        ),
        jobTable: <JobTable postings={protoShown} sort={settings.sort} messages={messages} marking={marking} onSort={onSort} />,
        sourceList: view && <SourceStatusList sources={view.sources} messages={messages} />,
        companyPanel: (
          <CompanyPanel
            companies={companies}
            systems={systems}
            messages={messages}
            notice={companyNotice && { kind: companyNotice.kind, text: companyNotice.text(messages) }}
            find={find}
            onAdd={addFoundCompany}
            onRemove={({ system, slug }) => changeCompanies((current) => removeCompany(current, system, slug))}
            onExport={() => saveFile?.("companies.json", exportCompanies(latestCompanies.current))}
            onImport={importFile}
            onImportUnreadable={() => setCompanyNotice({ kind: "problem", text: (t) => t.companies.importFailed(t.companies.fileUnreadable) })}
          />
        ),
        setupPanels: plugins && <SetupPanels setup={setup} plugins={plugins} messages={messages} testKey={testKey} onImportCompanies={importCompaniesForSetup} language={language} reach={reach} />,
        problem: (unreadable ?? saveProblem) !== undefined && (
          <p class="problem" role="alert">
            {unreadable === undefined ? messages.marks.saveFailed(saveProblem ?? "") : messages.marks.loadFailed(unreadable)}
          </p>
        ),
        banner,
        footer: credits.length > 0 && <SourceFooter credits={credits} messages={messages} />,
      },
    };
    return <Layout {...layoutProps} />;
  }
  return (
    <main class="radar">
      <header class="top">
        <h1>{messages.appTitle}</h1>
        <p class="summary" role="status">
          {phase.name === "loading" && messages.loading}
          {phase.name === "failed" && messages.loadFailed(phase.message)}
          {phase.name === "ready" &&
            (shown.length === listed.length ? messages.jobCount(shown.length) : messages.jobCountOf(shown.length, listed.length))}
        </p>
        <button type="button" onClick={refresh} disabled={phase.name === "loading"}>
          {messages.refresh}
        </button>
        <button type="button" aria-expanded={companiesOpen} onClick={() => setCompaniesOpen((open) => !open)}>
          {messages.companies.open}
        </button>
        {plugins && (
          <button type="button" aria-expanded={setup.view === "settings"} onClick={setup.toggleSettings}>
            {messages.setup.settingsOpen}
          </button>
        )}
      </header>
      {banner}
      {companiesOpen && (
        <CompanyPanel
          companies={companies}
          systems={systems}
          messages={messages}
          notice={companyNotice && { kind: companyNotice.kind, text: companyNotice.text(messages) }}
          find={find}
          onAdd={addFoundCompany}
          onRemove={({ system, slug }) => changeCompanies((current) => removeCompany(current, system, slug))}
          onExport={() => saveFile?.("companies.json", exportCompanies(latestCompanies.current))}
          onImport={importFile}
          onImportUnreadable={() => setCompanyNotice({ kind: "problem", text: (t) => t.companies.importFailed(t.companies.fileUnreadable) })}
        />
      )}
      {plugins && <SetupPanels setup={setup} plugins={plugins} messages={messages} testKey={testKey} onImportCompanies={importCompaniesForSetup} language={language} reach={reach} />}
      {(unreadable ?? saveProblem) !== undefined && (
        <p class="problem" role="alert">
          {unreadable === undefined ? messages.marks.saveFailed(saveProblem ?? "") : messages.marks.loadFailed(unreadable)}
        </p>
      )}
      {view && <SourceStatusList sources={view.sources} messages={messages} />}
      {known && everything.length === 0 && <p class="empty">{messages.noJobs}</p>}
      {known && everything.length > 0 && (
        <>
          <MarkViewBar
            selected={settings.markView}
            messages={messages}
            onSelect={(markView: MarkView) => changeSettings((current) => ({ ...current, markView }))}
          />
          <FilterBar
            filters={filters}
            options={options}
            messages={messages}
            onChange={changeFilters}
            onReset={() => changeFilters(DEFAULT_VIEW.filters)}
          />
          <p class="table-count">
            {messages.jobCountOf(shown.length, listed.length)}
          </p>
          {shown.length === 0 ? (
            <p class="empty">{listed.length === 0 ? messages.marks.emptyList : messages.noJobsMatch}</p>
          ) : (
            <JobTable
              postings={shown}
              sort={settings.sort}
              messages={messages}
              marking={
                canMark
                  ? {
                      onToggle: toggle,
                      onAppliedOn: (id: string, date: string) => changeMarks((current) => setAppliedOn(current, id, date)),
                    }
                  : undefined
              }
              onSort={(key: SortKey) => changeSettings((current) => ({ ...current, sort: toggleSort(current.sort, key) }))}
            />
          )}
        </>
      )}
      {credits.length > 0 && <SourceFooter credits={credits} messages={messages} />}
    </main>
  );
}
