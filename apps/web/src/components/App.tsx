import type { BrowserModel } from "../browser-embedder.js";
import type { PersistentStorage } from "../persistent-storage.js";
import { cachedResearch, companyIdentity, confirmSuggestedSkill, findRegion, memoryDocumentStore, namesCompany, openPositionsKey, parseRiskWeights, rememberResearch, researchFreshness, researchStoreOn, today, type Label, type ApplicationAnswerStore, type ApplicationStore, type CvVersionStore, type ExplanationStore, type LabelStore, type OpenPositionStore, type Rating, type ProfileMaster, type ProfileStore, type ProfileVariant, type RerankCache, type ResearchStore, type RiskWeightRow, type ShortlistStore, type VectorStore, type FindResult, type FoundBoard, type RegionDefinition, type SourcePlugin, type AiTelemetrySink, type TelemetryStore } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { addCompany, companyOfBoard, exportCompanies, hasCompany, importCompanies, removeCompany } from "../company-list.js";
import { loadCompanies, saveCompanies } from "../company-store.js";
import type { TextLoader } from "../full-text.js";
import type { Messages } from "../i18n/en.js";
import type { LanguageSwitch } from "../i18n/language.js";
import { effectiveFilters, filterJobs, filterOptions, matchesCompany, toggleSource, type JobFilters } from "../job-filters.js";
import { sortJobs, toggleSort, type SortKey } from "../job-sort.js";
import { loadDemotionPatterns } from "../demotion-pattern-store.js";
import { loadRiskWeights, saveRiskWeights } from "../risk-weights-store.js";
import { MARK_VIEWS, postingsInView, refinePostings, type MarkView, type Posting } from "../mark-views.js";
import type { KeyTester } from "../key-tester.js";
import type { MarkStore } from "../marks-store.js";
import { useApplications } from "./use-applications.js";
import { ApplicationLog } from "./ApplicationLog.js";
import { ApplicationNotices } from "./ApplicationNotices.js";
import { useApplicationLogRoute } from "./use-application-log-route.js";
import { changeMark, markOf, NO_MARKS, refreshPostings, type MarkKind, type Marks } from "../marks.js";
import type { RadarView, Reach } from "../radar.js";
import { labelOf, snapshotOf, withLabel, withoutLabel } from "../ratings.js";
import type { SourceCredit } from "../source-credits.js";
import type { RunSettings } from "../radar-settings.js";
import { filtersForVariant } from "../variant-filters.js";
import { DEFAULT_VIEW, loadViewSettings, saveViewSettings, type KeyValueStore, type ViewSettings } from "../view-settings.js";
import { ActiveFilters, activeFilterCount } from "./ActiveFilters.js";
import { FilterCard } from "./FilterCard.js";
import { JobDetail } from "./JobDetail.js";
import { JobTable } from "./JobTable.js";
import { MenuButton } from "./MenuButton.js";
import { MarkControls, type MarkActions } from "./MarkControls.js";
import { RatingControl, type RatingActions } from "./RatingControl.js";
import type { AiKeyTester, AiProviderFactory } from "../ai-keys.js";
import { aiTaskPlan } from "../ai-task-settings.js";
import { similarityEmbedder } from "../embedding-task.js";
import { type EvidenceStages } from "../evidence-stages.js";
import { judgeStage } from "../judge-task.js";
import { ExplainFit, type ExplainActions } from "./ExplainFit.js";
import { ExplanationBatch } from "./ExplanationBatch.js";
import { ApplicationAnswers, type ApplicationAnswersActions } from "./ApplicationAnswers.js";
import { TailorCv, type TailorCvActions } from "./TailorCv.js";
import { ExportReminder } from "./ExportReminder.js";
import { OfflineNote } from "./OfflineNote.js";
import { UpdateNote } from "./UpdateNote.js";
import { useAppUpdate } from "./use-app-update.js";
import type { AppUpdate } from "../service-worker-update.js";
import { useOnline } from "./use-online.js";
import { newProfileSession } from "../profile-session.js";
import { loadShortlistSize, saveShortlistSize } from "../shortlist-size.js";
import { ShortlistView, type ShortlistOrder, type ShortlistRow } from "./ShortlistView.js";
import { PrivacyProvider } from "./PrivacyLink.js";
import { SettingsDialog, type SettingsSection } from "./SettingsDialog.js";
import { SetupPanels } from "./SetupPanels.js";
import { Sidebar } from "./Sidebar.js";
import { SidePanel } from "./SidePanel.js";
import { SourceFooter } from "./SourceFooter.js";
import { TopBar } from "./TopBar.js";
import { useColorScheme } from "./use-color-scheme.js";
import { useCompanySearch } from "./use-company-search.js";
import { useDataAge } from "./use-data-age.js";
import { useDetailKeys } from "./use-detail-keys.js";
import { useDetailRoute } from "./use-detail-route.js";
import { useDrawer } from "./use-drawer.js";
import { useBackup } from "./use-backup.js";
import { useFullText } from "./use-full-text.js";
import { useOpenPositions } from "./use-open-positions.js";
import { useEmployerResearchResults } from "./use-employer-research.js";
import { EmployerResearch, type ResearchActions } from "./EmployerResearch.js";
import { useSetup } from "./use-setup.js";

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
  /** Loads a posting's full text by job id, for the detail page; without it (the snapshot view) the page shows the facts and "Open posting" only. */
  loadText?: TextLoader | undefined;
  /** Sends the test request of a key in the setup; without it keys are saved untested. */
  testKey?: KeyTester;
  /** Sends the test request of an AI key in the settings; without it an AI key is used untested. */
  testAiKey?: AiKeyTester;
  /** Whether an AI endpoint other than OpenAI's and `localhost:11434` may be chosen: only in the local web app. Defaults to off. */
  customEndpoints?: boolean;
  /** Builds the adapter of an AI provider with the key of this visit; without it the profile import cannot run. */
  createAiProvider?: AiProviderFactory;
  /** The model that runs in the browser, for the embedding task; without it the AI tasks page shows no download. */
  browserModel?: BrowserModel;
  /** Where the profile is kept; without it the settings have no profile section. */
  profileStore?: ProfileStore;
  /** Where the ratings of postings are kept; without it postings cannot be rated. */
  labelStore?: LabelStore;
  /** Where the open positions per company board are recorded after each live load and read for the detail page; without it nothing is recorded or shown. */
  openPositionStore?: OpenPositionStore;
  /** Where applications are kept; without it (the claude.ai artifact) marking a posting applied creates no application. */
  applicationStore?: ApplicationStore;
  /** Where saved CV versions are kept; without it a CV is not saved. */
  cvVersionStore?: CvVersionStore;
  /** Where answers to application questions are kept; without it none are stored or exported. */
  answerStore?: ApplicationAnswerStore;
  /** Where finished fit explanations are kept; without it "Explain fit" asks the provider on every press and nothing is stored or exported. */
  explanationStore?: ExplanationStore;
  /** Where finished employer research is kept for 30 days, so that every posting of a company shows it without a call and the backup carries it; without it a research is kept for this visit only. */
  researchStore?: ResearchStore;
  /** Where the telemetry records are kept; the backup carries them. Without it the backup has none. */
  telemetryStore?: TelemetryStore;
  /** Receives the cache-hit records of the explanation, research, embedding and rerank caches (the provider factory reports the calls themselves); without it cache hits are not recorded. */
  telemetrySink?: AiTelemetrySink;
  /** Where the last shortlist of each role variant is kept; without it a shortlist is gone when the page closes. No backup carries it. */
  shortlistStore?: ShortlistStore;
  /** Where the embedding vectors of earlier shortlist runs are kept, so that a later run embeds only new or changed postings. */
  vectorStore?: VectorStore;
  /** Where the reranking results of earlier shortlist runs are kept, so that a later run scores only new or changed postings. */
  rerankCache?: RerankCache;
  /** The id of a profile that is saved for the first time; defaults to a random one. */
  newProfileId?: () => string;
  /** Asks the browser to keep the local data and tells whether it will; without it nothing is asked. */
  requestPersistence?: () => Promise<PersistentStorage>;
  /** Reloads the page after data was restored from a file; defaults to the browser's reload. */
  reload?: () => void;
  /** A new version of the installed app that waits for the user; absent where no service worker is registered. */
  appUpdate?: AppUpdate;
  /** The clock for the posting age filter and the application date; defaults to `Date.now`. */
  now?: () => number;
  /** Which sources the app's transport can call (`browser`: only those with CORS); defaults to `browser`. */
  reach?: Reach;
  /** Shown under the top bar, for example the snapshot controls. */
  banner?: ComponentChildren;
}

const untested: KeyTester = async () => ({ result: "unverified" });

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A first rating that cannot be saved because the posting's full text is not available; nothing was written. */
class TextUnavailable extends Error {
  readonly text: (texts: Messages) => string;
  constructor(text: (texts: Messages) => string) {
    super("The full text is not available");
    this.text = text;
  }
}

/** The radar: the sidebar (lists, sources, companies, settings), the top bar with the search and the filter card, the active filters and the job table. */
export function App({ load, messages, language, storage, markStore, starterCompanies = [], systems = new Map(), find, saveFile, plugins, loadText, testKey = untested, testAiKey, customEndpoints = false, createAiProvider, browserModel, profileStore, labelStore, openPositionStore, applicationStore, answerStore, cvVersionStore, explanationStore, researchStore, telemetryStore, telemetrySink, shortlistStore, vectorStore, rerankCache, newProfileId, credits = [], now = Date.now, reach = "browser", banner, requestPersistence, reload, appUpdate }: AppProps) {
  const colorScheme = useColorScheme(storage);
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  // When the data on screen is from: for a live load, now less the age of its oldest cached page; for a snapshot, when it was taken.
  const [dataFrom, setDataFrom] = useState<number | undefined>();
  const dataAge = useDataAge(dataFrom, now);
  const online = useOnline();
  const updateReady = useAppUpdate(appUpdate);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Whether the shortlist of the chosen role variant shows in place of the table.
  const [shortlistOpen, setShortlistOpen] = useState(false);
  // How many postings of the shortlist the view shows; the run keeps more, so a change needs no new run.
  const [shortlistSize, setShortlistSize] = useState(() => loadShortlistSize(storage));
  const changeShortlistSize = (size: number) => {
    setShortlistSize(size);
    saveShortlistSize(storage, size);
  };
  // The postings the shortlist view shows now, in its order, so that the detail page steps through them.
  const [shortlistOrder, setShortlistOrder] = useState<ShortlistOrder | undefined>();
  // The section the settings dialog is open on; undefined while it is closed.
  const [settingsSection, setSettingsSection] = useState<SettingsSection | undefined>();
  const filtersId = useId();
  const sidebarId = useId();
  // The sidebar as a drawer on narrow screens.
  const drawer = useDrawer();
  const [settings, setSettings] = useState<ViewSettings>(() => loadViewSettings(storage));
  // The weight table of the employer risk: every explanation is calculated from it, so a change applies at once.
  const [riskWeights, setRiskWeights] = useState(() => loadRiskWeights(storage));
  // The demotion patterns, read again whenever the settings dialog closes; unreadable stored patterns count as none.
  const [patternsRead, setPatternsRead] = useState(0);
  const demotionPatterns = useMemo(() => (applicationStore ? (loadDemotionPatterns(storage).list ?? []) : undefined), [storage, applicationStore, patternsRead]);
  const changeRiskWeights = (table: readonly RiskWeightRow[]) => {
    saveRiskWeights(storage, table);
    setRiskWeights({ table: parseRiskWeights(table) });
  };
  // Changes made before the next render build on each other instead of on the same old settings.
  // What the profile page keeps while the settings dialog is closed (a review in progress, the estimates of the last import).
  const profileSession = useRef(newProfileSession());
  const latest = useRef(settings);
  const changeSettings = (change: (current: ViewSettings) => ViewSettings) => {
    latest.current = change(latest.current);
    setSettings(latest.current);
    saveViewSettings(storage, latest.current);
  };

  // The role variants of the saved profile, read on start and again whenever the settings dialog closes, where they are
  // managed. A profile that cannot be read has no variants to offer; the settings report why.
  const [variants, setVariants] = useState<readonly ProfileVariant[]>([]);
  // The facts the variants point at, for the explanation of a posting.
  const [master, setMaster] = useState<ProfileMaster | undefined>();
  // The version of that profile: a stored explanation is valid only for the version it was made for.
  const [profileVersion, setProfileVersion] = useState(0);
  // The ATS check in the CV editor asks for the fit explanation of the open posting; a counter, so that each press counts once.
  const [explainRequest, setExplainRequest] = useState(0);
  // The fit scores known in this visit (explained by the batch, or found stored by it), by posting and variant, and the postings ticked for the batch.
  const [fitScores, setFitScores] = useState<ReadonlyMap<string, number>>(new Map());
  const [batchTicked, setBatchTicked] = useState<ReadonlySet<string>>(new Set());
  const [hasProfile, setHasProfile] = useState(false);
  const settingsClosed = settingsSection === undefined;
  useEffect(() => {
    if (!profileStore || !settingsClosed) return;
    let current = true;
    profileStore.load().then(
      (profile) => {
        if (!current) return;
        const loaded = profile?.variants ?? [];
        setVariants(loaded);
        setMaster(profile?.master);
        setProfileVersion(profile?.profileVersion ?? 0);
        setHasProfile(profile !== undefined);
        // A selection whose variant is gone (deleted in the settings) is dropped, so that a new variant with the same id does not appear selected without its preset.
        if (latest.current.variantId !== undefined && !loaded.some(({ id }) => id === latest.current.variantId)) changeSettings(({ variantId: _gone, ...rest }) => rest);
      },
      () => {
        if (!current) return;
        setVariants([]);
        setMaster(undefined);
        setProfileVersion(0);
        setHasProfile(false);
      },
    );
    return () => {
      current = false;
    };
  }, [profileStore, settingsClosed]);
  // Choosing a variant (again) presets the region, work model and role filters; the filters stay the user's to change. A
  // variant that is not in the profile any more is not shown as selected.
  const selectedVariant = variants.find(({ id }) => id === settings.variantId);
  const selectVariant = (id: string) => {
    const chosen = variants.find((candidate) => candidate.id === id);
    if (!chosen) return;
    drawer.close();
    leaveForList();
    changeSettings((current) => ({ ...current, filters: filtersForVariant(current.filters, chosen), variantId: id }));
  };

  // The company list is the user's own once they change it; until then it is the starter list. A stored list that cannot
  // be read is never replaced: the starter list is shown and changes are not saved.
  const [stored] = useState(() => loadCompanies(storage));
  const [companies, setCompanies] = useState<readonly CompanyEntry[]>(() => stored.list ?? starterCompanies);
  const latestCompanies = useRef(companies);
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
  /** Puts a board on the company list; false when it is on the list already. Throws when the board cannot be added. */
  const addBoard = (board: FoundBoard): boolean => {
    const entry = companyOfBoard(board);
    if (hasCompany(latestCompanies.current, entry.system, entry.slug)) return false;
    changeCompanies((current) => addCompany(current, entry));
    return true;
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
  const setup = useSetup({ plugins, storage, messages, roles: settings.filters.roles, saveFile, reach, testAiKey, customEndpoints, createAiProvider });
  // A refresh that fails after a success keeps the answer; only the first success counts.
  const [firstLoadDone, setFirstLoadDone] = useState(false);
  if (phase.name === "ready" && !firstLoadDone) setFirstLoadDone(true);
  const backup = useBackup({ storage, markStore, profileStore, labelStore, openPositionStore, applicationStore, answerStore, cvVersionStore, explanationStore, researchStore, telemetryStore, customEndpoints, saveFile, now, hasProfile, requestPersistence, ready: firstLoadDone, reload });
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
  const applications = useApplications(applicationStore, loadText, cvVersionStore);
  // Applied marks from before the application log become applications once; a later start finds them and makes nothing.
  useEffect(() => applications.migrate(markStore), [markStore, applicationStore]);
  const toggle = ({ row }: Posting, kind: MarkKind) => {
    const day = today(now());
    const wasApplied = markOf(latestMarks.current, row.id)?.kind === "applied";
    const removing = markOf(latestMarks.current, row.id)?.kind === kind;
    const change = () => changeMarks((current) => changeMark(current, removing ? { type: "unmark", id: row.id } : { type: "mark", posting: row, kind, day }));
    // Leaving "applied" may discard the application, which asks first; nothing changes until the user has answered.
    if (wasApplied) applications.onLeavingApplied(row.id, change);
    else change();
    if (kind === "applied" && !removing) {
      const variantId = selectedVariant?.id ?? (variants.length === 1 ? variants[0]?.id : undefined);
      applications.onApplied(row, { variantId, day, knownText: text.name === "ready" && detail?.row.id === row.id ? text.text : undefined });
    }
  };

  // The ratings stay unset until they are read. Ratings that cannot be read are never replaced: the list works without them.
  const [labels, setLabels] = useState<readonly Label[] | undefined>();
  const [labelsUnreadable, setLabelsUnreadable] = useState<string | undefined>();
  // Single labels that cannot be read are skipped and reported; the other ratings keep working.
  const [labelsSkipped, setLabelsSkipped] = useState<{ count: number; message: string } | undefined>();
  // Like the other problems, a rating problem keeps how to word itself, so that it is worded in the current language.
  const [ratingProblem, setRatingProblem] = useState<{ text: (texts: Messages) => string } | undefined>();
  // The labels as the last finished write left them: a queued write decides from these, not from a stale render.
  const latestLabels = useRef<readonly Label[] | undefined>(undefined);
  const ratingWrites = useRef<Promise<unknown>>(Promise.resolve());
  const changeLabels = (change: (current: readonly Label[]) => readonly Label[]) => {
    latestLabels.current = change(latestLabels.current ?? []);
    setLabels(latestLabels.current);
  };
  const readLabels = async (store: LabelStore) => {
    const { labels: readable, unreadable } = await store.listReadable();
    latestLabels.current = readable;
    setLabels(readable);
    setLabelsSkipped(unreadable.length === 0 ? undefined : { count: unreadable.length, message: unreadable[0] ?? "" });
  };
  useEffect(() => {
    setLabels(undefined);
    latestLabels.current = undefined;
    setLabelsUnreadable(undefined);
    setLabelsSkipped(undefined);
    if (!labelStore) return;
    let current = true;
    labelStore.listReadable().then(
      ({ labels: readable, unreadable }) => {
        if (!current) return;
        latestLabels.current = readable;
        setLabels(readable);
        if (unreadable.length > 0) setLabelsSkipped({ count: unreadable.length, message: unreadable[0] ?? "" });
      },
      (error: unknown) => current && setLabelsUnreadable(messageOf(error)),
    );
    return () => {
      current = false;
    };
  }, [labelStore]);
  /**
   * Runs the rating writes one after another, so that a quick rate-then-remove reaches the store in the order of the
   * clicks and each write decides from the labels the one before left. After a failed write the labels are read again,
   * so that the screen shows what the store holds.
   */
  const writeRating = (write: (labels: readonly Label[]) => Promise<void>) => {
    if (!labelStore || !latestLabels.current) return;
    const store = labelStore;
    ratingWrites.current = ratingWrites.current.then(async () => {
      try {
        await write(latestLabels.current ?? []);
        setRatingProblem(undefined);
      } catch (error) {
        if (error instanceof TextUnavailable) {
          setRatingProblem({ text: error.text });
          return;
        }
        setRatingProblem({ text: (t: Messages) => t.ratings.saveFailed(messageOf(error)) });
        await readLabels(store).catch(() => undefined);
      }
    });
  };
  /**
   * Rates the posting for the variant. The first rating freezes the posting's fields and full text, which are loaded on
   * demand when the detail page has not loaded them; where they cannot be loaded nothing is saved and the user is told
   * why. Changing a rating needs no text: the store keeps the first snapshot.
   */
  const rate = (posting: Posting, variantId: string, rating: Rating) => {
    const { row } = posting;
    const day = today(now());
    writeRating(async (current) => {
      let snapshot;
      if (labelOf(current, variantId, row.id) === undefined) {
        let fullText: string;
        if (text.name === "ready" && detail?.row.id === row.id) fullText = text.text;
        else if (!loadText) throw new TextUnavailable((t) => t.ratings.noText);
        else {
          try {
            fullText = await loadText(row.id);
          } catch (error) {
            throw new TextUnavailable((t) => t.ratings.textFailed(messageOf(error)));
          }
        }
        snapshot = snapshotOf(row, fullText);
      }
      const saved = await labelStore?.rate({ variantId, postingId: row.id, rating, ratedOn: day, ...(snapshot ? { snapshot } : {}) });
      if (saved) changeLabels((labelsNow) => withLabel(labelsNow, saved));
    });
  };
  const removeRating = ({ row }: Posting, variantId: string) => {
    writeRating(async () => {
      await labelStore?.remove(variantId, row.id);
      changeLabels((labelsNow) => withoutLabel(labelsNow, variantId, row.id));
    });
  };

  // The selected region goes to the sources, so that those which filter by place ask for the region's jobs
  // instead of the first pages of every region. Reloads within the freshness window come from the cache.
  const region = findRegion(settings.filters.region);
  const requests = useRef(0);
  // How many runs recorded their open positions; the detail page reads the history again after each.
  const [recorded, setRecorded] = useState(0);
  // Why the last recording left a company out (its stored history cannot be read); the rest of the run was recorded.
  const [historyProblem, setHistoryProblem] = useState<string | undefined>();
  const refresh = useCallback(() => {
    const request = ++requests.current;
    const isCurrent = () => request === requests.current;
    setPhase(({ view }) => ({ name: "loading", ...(view ? { view } : {}) }));
    load(region, companies, setup.run).then(
      (view) => {
        if (!isCurrent()) return;
        setPhase({ name: "ready", view });
        // Only a live load records: a snapshot shows an earlier day. The history is a best-effort log: a run that cannot record still shows its jobs.
        if (openPositionStore && view.fetchedAt === undefined && view.openPositions && view.openPositions.length > 0) {
          // The page reads the history again either way.
          openPositionStore
            .record(view.openPositions, today(now()))
            .then(
              () => isCurrent() && setHistoryProblem(undefined),
              (error: unknown) => isCurrent() && setHistoryProblem(error instanceof Error ? error.message : String(error)),
            )
            .then(() => isCurrent() && setRecorded((count) => count + 1));
        }
        setDataFrom(view.fetchedAt ?? now() - Math.max(0, ...view.sources.map(({ cacheAgeMs }) => cacheAgeMs ?? 0)));
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        if (isCurrent()) setPhase(({ view }) => ({ name: "failed", message, ...(view ? { view } : {}) }));
      },
    );
  }, [load, region, companies, setup.run, openPositionStore]);
  useEffect(refresh, [refresh]);

  const { view } = phase;
  const latestView = useRef(view);
  latestView.current = view;
  const setCompanyFilter = (company: string) => changeSettings((current) => ({ ...current, filters: { ...current.filters, company } }));
  const boardSearch = useCompanySearch({
    find,
    addBoard,
    removeEntries: (entries) => changeCompanies((current) => entries.reduce((list, { system, slug }) => removeCompany(list, system, slug), current)),
    setCompany: setCompanyFilter,
    currentView: () => latestView.current,
  });
  // The result of a search stays only while the company filter is the board it found: a removed chip, a reset or
  // another company drops it, so that its status and Undo do not outlive the filter.
  useEffect(() => {
    const { state, cancel } = boardSearch;
    if (state.name !== "found") return;
    const chosen = settings.filters.company.trim();
    if (chosen === "" || !matchesCompany(state.board.name, chosen)) cancel();
  }, [boardSearch.state, settings.filters.company]);
  // A marked posting keeps a copy of what the source advertised; a new load brings the copies up to date.
  useEffect(() => {
    if (view && canMark) changeMarks((current) => refreshPostings(current, view.rows));
  }, [view, canMark]);

  const known = view && marks ? { view, marks } : undefined;
  const everything = useMemo(() => (known ? postingsInView(known.view, known.marks, "all") : []), [view, marks]);
  const options = useMemo(() => filterOptions(everything.map(({ row }) => row)), [everything]);
  // What the shortlist run ranks: every posting the app holds, whatever the table's filters show. A snapshot holds no summaries to rank.
  const rankable = useMemo(() => [...(view?.summaries?.values() ?? [])], [view]);
  const postingsById = useMemo(() => new Map(everything.map((posting) => [posting.row.id, posting])), [everything]);
  const filters = effectiveFilters(settings.filters, options);
  const listed = known ? postingsInView(known.view, known.marks, settings.markView) : [];
  const shown = refinePostings(listed, (rows) => sortJobs(filterJobs(rows, filters, { now: now() }), settings.sort, messages.locale));
  // The shortlist rows the chosen list, the filters and the search leave: the same postings the job list would show, in the shortlist's order. A listed posting that is no longer loaded has nothing to filter by and shows only in "All" without filters.
  const refineShortlist = (rows: readonly ShortlistRow[]): readonly ShortlistRow[] => {
    const kept = new Set(shown.map(({ row }) => row.id));
    const unfiltered = settings.markView === "all" && activeFilterCount(filters) === 0;
    return rows.filter(({ entry, posting }) => (posting ? kept.has(entry.postingId) : unfiltered));
  };
  // The posting whose detail page is open, by id; it lives in the address and the browser's history. It is looked up
  // among every posting, not among the listed ones, so that the page stays open when a mark takes the posting out of
  // the current list.
  const route = useDetailRoute();
  const openId = route.openId;
  const detail = openId === undefined ? undefined : everything.find(({ row }) => row.id === openId);
  const text = useFullText(loadText, detail?.row.id);
  const detailSummary = detail ? view?.summaries?.get(detail.row.id) : undefined;
  const openPositions = useOpenPositions(openPositionStore, detailSummary ? openPositionsKey(detailSummary) : undefined, today(now()), recorded);
  // The employer research of this visit, by company: the panel makes it, and the risk breakdown of every posting of the company uses it.
  // A company that is not named (empty, a legal form only, "Confidential") has no key and cannot be researched.
  const researched = useEmployerResearchResults();
  // Where the shortlist reads research from: the kept store, or, without one, what this visit researched.
  const visitResearch = useMemo(() => researchStoreOn(memoryDocumentStore()), []);
  const shortlistResearch = researchStore ?? visitResearch;
  const researchKey = detail && namesCompany(detail.row.company) ? companyIdentity({ id: detail.row.id, source: detail.row.sourceId, company: detail.row.company }) : undefined;
  const research = researchKey === undefined ? undefined : researched.byCompany[researchKey];
  // A result found earlier (this browser keeps it for 30 days) is shown for every posting of the company without a request.
  const seedResearch = researched.seed;
  const researchProvider = useRef(setup.aiTasks.settings.research.provider);
  researchProvider.current = setup.aiTasks.settings.research.provider;
  useEffect(() => {
    if (!researchStore || researchKey === undefined) return;
    let current = true;
    // A fresh stored result stands in for a research: it is reported as a cache hit of the research task, under the provider the task has now.
    const hit = telemetrySink ? { sink: telemetrySink, provider: researchProvider.current } : undefined;
    void cachedResearch(researchStore, researchKey, now(), hit).then((found) => {
      if (current && found) seedResearch(researchKey, found.assessment);
    });
    return () => void (current = false);
  }, [researchStore, researchKey, seedResearch, now, telemetrySink]);
  // A result older than 30 days is shown as stale and is not taken into the risk until the employer is researched again.
  const freshResearch = research && researchFreshness(research.researchedOn, now()).freshness === "fresh" ? research : undefined;
  // The place in the list and where the list was when the page opened, so that closing returns to it.
  const listPlace = useRef<{ scrollY: number; id: string } | undefined>(undefined);
  const wasOpen = useRef(false);
  const openDetail = ({ row }: Posting) => {
    listPlace.current = { scrollY: window.scrollY, id: row.id };
    window.scrollTo(0, 0);
    route.open(row.id);
  };
  // Closing for any reason (button, breadcrumb, Esc, the browser's back) puts the list where it was; a click on a list
  // or a source in the sidebar leaves it at the top.
  const backToList = () => route.close();
  // The application log shows in place of the radar; opening it leaves the posting page without a history entry of its own.
  const applicationLog = useApplicationLogRoute();
  const logOpen = applicationStore !== undefined && applicationLog.location.open;
  const leaveForList = () => {
    if (logOpen) applicationLog.close();
    if (openId === undefined) return;
    listPlace.current = undefined;
    route.close();
  };
  useEffect(() => {
    if (detail) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const place = listPlace.current;
    if (!place) return;
    window.scrollTo(0, place.scrollY);
    [...document.querySelectorAll<HTMLElement>("tr[data-posting]")].find((row) => row.dataset["posting"] === place.id)?.focus({ preventScroll: true });
  }, [detail]);
  // A posting that is not in the radar any more (and has no mark) leaves nothing to show: the list is back.
  useEffect(() => {
    if (openId !== undefined && known && !detail) route.drop();
  }, [openId, known !== undefined, detail]);
  // The job before and after the open one in the list on screen, with its position. A posting a mark took out of the
  // list stays open but has no place in it, so there is nothing to step to.
  // Opened from the shortlist, the page steps through the shortlist's rows in its order instead.
  const steps = shortlistOpen ? (shortlistOrder?.ids ?? []) : shown.map(({ row }) => row.id);
  const position = detail ? steps.indexOf(detail.row.id) : -1;
  const stepTo = (direction: -1 | 1) => {
    const target = position < 0 ? undefined : steps[position + direction];
    if (target === undefined) return;
    if (listPlace.current) listPlace.current = { ...listPlace.current, id: target };
    window.scrollTo(0, 0);
    route.step(target);
  };
  // Esc and j / k belong to the page, not to the settings dialog, the setup assistant or the drawer over it.
  useDetailKeys({ active: detail !== undefined && !logOpen && settingsSection === undefined && setup.view === "closed" && !drawer.open, onClose: backToList, onStep: stepTo });
  const changeFilters = (next: JobFilters) => changeSettings((current) => ({ ...current, filters: next }));
  // How many jobs of the company a search found are loaded; they are not before the reload that its adding started has ended.
  const found = boardSearch.state.name === "found" ? boardSearch.state : undefined;
  const reloading = found?.waitingFor !== undefined && found.waitingFor.view === view;
  const loadedJobs = (board: FoundBoard) => view?.rows.filter((row) => matchesCompany(row.company, board.name)).length;
  const jobsInList: number | "loading" | undefined = found === undefined ? undefined : reloading ? (phase.name === "failed" ? undefined : "loading") : loadedJobs(found.board);
  const boards = find
    ? {
        state: boardSearch.state,
        jobsInList,
        regionChosen: region !== undefined,
        listed: (board: FoundBoard) => hasCompany(companies, board.system, board.slug),
        onSearch: boardSearch.search,
        onCancel: boardSearch.cancel,
        onUndo: boardSearch.undo,
        onAddOther: boardSearch.addOther,
      }
    : undefined;
  const counts = known ? (Object.fromEntries(MARK_VIEWS.map((markView) => [markView, postingsInView(known.view, known.marks, markView).length])) as Record<MarkView, number>) : undefined;
  const status =
    phase.name === "loading"
      ? messages.loading
      : phase.name === "failed"
        ? messages.loadFailed(phase.message)
        : shortlistOpen
          ? shortlistOrder === undefined
            ? ""
            : shortlistOrder.ids.length === shortlistOrder.listed
              ? messages.shortlist.count(shortlistOrder.listed)
              : messages.shortlist.countOf(shortlistOrder.ids.length, shortlistOrder.listed)
          : shown.length === listed.length
          ? messages.jobCount(shown.length)
          : messages.jobCountOf(shown.length, listed.length);
  // The settings dialog and the setup assistant never show together: opening the dialog puts the assistant aside,
  // and restarting the assistant closes the dialog.
  const openSettings = (section: SettingsSection) => {
    drawer.close();
    setup.close();
    setSettingsSection(section);
  };
  const reopenSetup = () => {
    setSettingsSection(undefined);
    setup.reopenSetup();
  };
  const marking: MarkActions | undefined = canMark
    ? { onToggle: toggle, onAppliedOn: (id: string, date: string) => {
          changeMarks((current) => changeMark(current, { type: "appliedOn", id, appliedOn: date }));
          applications.onAppliedOn(id, date);
        } }
    : undefined;
  const rating: RatingActions | undefined = labelStore && labels && labelsUnreadable === undefined ? { variants, labels, canStart: loadText !== undefined, onRate: rate, onRemove: removeRating } : undefined;
  // The list rates for the variant the user chose, or for the only one; with several and none chosen it offers no rating.
  const listVariant = selectedVariant ?? (variants.length === 1 ? variants[0] : undefined);
  const scoreKey = (postingId: string, variantId: string) => `${postingId}\n${variantId}`;
  const explanationModel = setup.aiTasks.settings.explanation.model;
  // A score belongs to the profile version and the model it was made with; a new one makes the known scores out of date.
  useEffect(() => setFitScores(new Map()), [profileVersion, explanationModel]);
  const fitInList = (posting: Posting) => {
    const known = variants.flatMap((variant) => {
      const score = fitScores.get(scoreKey(posting.row.id, variant.id));
      return score === undefined ? [] : [{ variant, score }];
    });
    return known.length === 0 ? null : (
      <span class="fit-scores" data-part="fit-scores">
        {known.map(({ variant, score }) => (
          <span key={variant.id} class="fit-score-chip" data-variant={variant.id} title={messages.explanationBatch.fitInListLabel(variant.label, score)}>
            {messages.explanationBatch.fitInList(variant.label, score)}
          </span>
        ))}
      </span>
    );
  };
  const listActions =
    marking || (rating && listVariant)
      ? (posting: Posting) => (
          <>
            {marking && <MarkControls posting={posting} messages={messages} marking={marking} />}
            {rating && listVariant && <RatingControl posting={posting} variant={listVariant} label={labelOf(rating.labels, listVariant.id, posting.row.id)} messages={messages} actions={rating} />}
          </>
        )
      : undefined;
  // The detail page rates for every variant of the profile, one control each.
  const detailActions =
    marking || rating
      ? (posting: Posting) => (
          <>
            {marking && <MarkControls posting={posting} messages={messages} marking={marking} />}
            {rating &&
              (rating.variants.length === 0 ? (
                <p class="detail-note">{messages.ratings.noVariants}</p>
              ) : (
                <section class="detail-ratings" aria-label={messages.ratings.heading}>
                  <h3>{messages.ratings.heading}</h3>
                  {rating.variants.map((variant) => (
                    <RatingControl key={variant.id} posting={posting} variant={variant} label={labelOf(rating.labels, variant.id, posting.row.id)} messages={messages} actions={rating} showVariant />
                  ))}
                </section>
              ))}
          </>
        )
      : undefined;
  // The explanation runs on the explanation task as the user set it up, for the variants and facts of the saved profile.
  const confirmSkill = profileStore
    ? async (skill: string) => {
        const confirmed = await confirmSuggestedSkill(profileStore, skill);
        // The saved profile has a new version, so a stored explanation for the earlier one is no longer valid here.
        setVariants(confirmed.profile.variants);
        setMaster(confirmed.profile.master);
        setProfileVersion(confirmed.profile.profileVersion);
        setHasProfile(true);
        return confirmed;
      }
    : undefined;
  // The embedding and judge stages of the evidence check: the same for the explanation, the CV and the application answers.
  const evidenceStages: EvidenceStages = {
    embedder: () => similarityEmbedder(setup.aiTasks.settings.embedding, setup.aiTasks.providerFor, browserModel),
    judge: () => judgeStage(setup.aiTasks.settings.judge, setup.aiTasks.providerFor),
  };
  const explain: ExplainActions | undefined = profileStore
    ? { confirmSkill, variants, master, setting: setup.aiTasks.settings.explanation, plan: aiTaskPlan("explanation", setup.aiTasks.settings, setup.aiTasks.configured), providerFor: setup.aiTasks.providerFor, telemetry: telemetrySink, store: explanationStore, profileVersion, rating, ...evidenceStages }
    : undefined;
  // The batch explanation of the interesting view: the ticked postings of the list, or all listed ones when none is ticked.
  const batchOpen = settings.markView === "interesting" && explain !== undefined && loadText !== undefined;
  // Ticks hidden by a search or filter do not count: only the ticked postings that are shown are explained, and none of them means the whole list.
  const tickedShown = shown.filter(({ row }) => batchTicked.has(row.id));
  const batchPostings = tickedShown.length === 0 ? shown : tickedShown;
  const batchTickedCount = tickedShown.length;
  // "Tailor CV" runs on the CV generation task as the user set it up, for the variant selected in the sidebar (the only one when there is one).
  const tailorCv: TailorCvActions | undefined = profileStore
    ? { variant: listVariant, master, setting: setup.aiTasks.settings["cv-generation"], plan: aiTaskPlan("cv-generation", setup.aiTasks.settings, setup.aiTasks.configured), providerFor: setup.aiTasks.providerFor, store: cvVersionStore, applications: applicationStore, stages: evidenceStages, explanations: explanationStore ? { store: explanationStore, model: setup.aiTasks.settings.explanation.model, profileVersion, onExplain: () => setExplainRequest((now) => now + 1) } : undefined }
    : undefined;
  const answerActions: ApplicationAnswersActions | undefined =
    profileStore && answerStore && applicationStore ? { variant: listVariant, master, setting: setup.aiTasks.settings["cv-generation"], plan: aiTaskPlan("cv-generation", setup.aiTasks.settings, setup.aiTasks.configured), providerFor: setup.aiTasks.providerFor, store: answerStore, applications: applicationStore, now, stages: evidenceStages } : undefined;
  // The research runs on the research task as the user set it up, for the one company of the open posting.
  const researchActions: ResearchActions | undefined =
    createAiProvider && detail
      ? {
          setting: setup.aiTasks.settings.research,
          plan: aiTaskPlan("research", setup.aiTasks.settings, setup.aiTasks.configured),
          providerFor: setup.aiTasks.providerFor,
          canCall: setup.aiTasks.canCall,
          openPositions: openPositionStore,
          now,
          persisted: researchStore !== undefined,
          result: research,
          onResult: async (assessment) => {
            if (researchKey === undefined) return true;
            researched.put(researchKey, assessment);
            const kept = await rememberResearch(shortlistResearch, researchKey, assessment);
            return researchStore ? kept : true;
          },
        }
      : undefined;
  const menu = <MenuButton messages={messages} open={drawer.open} controls={sidebarId} onToggle={drawer.toggle} />;
  return (
    <PrivacyProvider value={() => openSettings("privacy")}>
    <div class="shell">
      <Sidebar
        messages={messages}
        id={sidebarId}
        open={drawer.open}
        drawerRef={drawer.ref}
        onCloseDrawer={drawer.close}
        selected={settings.markView}
        counts={counts}
        onSelect={(markView: MarkView) => {
          drawer.close();
          leaveForList();
          changeSettings((current) => ({ ...current, markView }));
        }}
        sources={view?.sources}
        selectedSources={filters.sources}
        onToggleSource={(source) => {
          drawer.close();
          leaveForList();
          changeSettings((current) => ({ ...current, filters: { ...current.filters, sources: toggleSource(current.filters.sources, source) } }));
        }}
        variants={{ items: variants, selected: selectedVariant?.id, onSelect: selectVariant }}
        shortlist={
          profileStore && variants.length > 0
            ? {
                open: shortlistOpen && !logOpen,
                onToggle: () => {
                  drawer.close();
                  leaveForList();
                  setShortlistOpen((open) => !open || logOpen);
                },
              }
            : undefined
        }
        companyCount={companies.length}
        companiesOpen={settingsSection === "companies"}
        onToggleCompanies={() => openSettings("companies")}
        settingsOpen={settingsSection !== undefined && settingsSection !== "companies"}
        onToggleSettings={plugins ? () => openSettings("appearance") : undefined}
        applications={
          applicationStore
            ? {
                open: logOpen,
                onToggle: () => {
                  drawer.close();
                  if (logOpen) return;
                  if (openId !== undefined) route.drop();
                  applicationLog.open();
                },
              }
            : undefined
        }
      />
      {logOpen ? (
        <main class="radar">
          <ApplicationLog store={applicationStore} cvVersionStore={cvVersionStore} messages={messages} route={applicationLog} clock={{ today: today(now()), periodDays: setup.settings.noAnswerDays }} variants={variants} classify={{ setting: setup.aiTasks.settings["mail-classification"], plan: aiTaskPlan("mail-classification", setup.aiTasks.settings, setup.aiTasks.configured), providerFor: setup.aiTasks.providerFor }} rejectionSummary={{ setting: setup.aiTasks.settings["rejection-summary"], plan: aiTaskPlan("rejection-summary", setup.aiTasks.settings, setup.aiTasks.configured), providerFor: setup.aiTasks.providerFor, storage, onPatternsChanged: () => setPatternsRead((count) => count + 1) }} menu={menu} />
        </main>
      ) : (
      <main class="radar">
        {!detail && (
          <>
            <TopBar
              messages={messages}
              title={shortlistOpen ? messages.shortlist.title : messages.marks.viewNames[settings.markView]}
              search={filters.text}
              onSearch={(text) => changeFilters({ ...filters, text })}
              activeFilters={activeFilterCount(filters)}
              filtersOpen={filtersOpen}
              filtersId={filtersId}
              onToggleFilters={() => setFiltersOpen((open) => !open)}
              status={status}
              statusIsCount={phase.name === "ready"}
              menu={menu}
              age={dataAge === undefined ? undefined : messages.layout.updated(dataAge)}
              loading={phase.name === "loading"}
              onRefresh={refresh}
              card={
                filtersOpen && (
                  <FilterCard id={filtersId} filters={filters} options={options} rows={everything.map(({ row }) => row)} messages={messages} boards={boards} onChange={changeFilters} onReset={() => { boardSearch.cancel(); changeSettings(({ variantId: _reset, ...rest }) => ({ ...rest, filters: DEFAULT_VIEW.filters })); }} />
                )
              }
            />
            {!filtersOpen && <ActiveFilters filters={filters} options={options} messages={messages} onChange={changeFilters} />}
          </>
        )}
        {banner}
        {!online && <OfflineNote messages={messages} />}
        {updateReady && appUpdate && <UpdateNote messages={messages} onReload={() => appUpdate.apply()} />}
        {!detail && backup.reminder && <ExportReminder messages={messages} days={backup.reminder.days} onExport={() => void backup.exportAll()} />}
        {settingsClosed && backup.notice?.kind === "problem" && (
          <p class="problem" role="alert">
            {backup.notice.text(messages.setup.backup)}
          </p>
        )}
        {historyProblem !== undefined && (
          <p class="problem" role="alert">
            {messages.detail.openPositions.recordFailed(historyProblem)}
          </p>
        )}
        {labelsUnreadable !== undefined && (
          <p class="problem" role="alert">
            {messages.ratings.loadFailed(labelsUnreadable)}
          </p>
        )}
        {labelsSkipped !== undefined && (
          <p class="problem" role="alert">
            {messages.ratings.someUnreadable(labelsSkipped.count, labelsSkipped.message)}
          </p>
        )}
        {ratingProblem !== undefined && (
          <p class="problem" role="alert">
            {ratingProblem.text(messages)}
          </p>
        )}
        <ApplicationNotices messages={messages} notices={applications.notices} />
        {(unreadable ?? saveProblem) !== undefined && (
          <p class="problem" role="alert">
            {unreadable === undefined ? messages.marks.saveFailed(saveProblem ?? "") : messages.marks.loadFailed(unreadable)}
          </p>
        )}
        {detail && <JobDetail
            posting={detail}
            messages={messages}
            text={text}
            openPositions={openPositions}
            actions={detailActions}
            explanation={
              <>
                {explain && <ExplainFit key={detail.row.id} request={explainRequest > 0 ? { count: explainRequest, variantId: tailorCv?.variant?.id } : undefined} posting={detail} text={text} messages={messages} actions={explain} openPositions={openPositions} research={freshResearch} weights={riskWeights.table} patterns={demotionPatterns} />}
                {tailorCv && <TailorCv key={`cv-${detail.row.id}-${tailorCv.variant?.id ?? ""}`} posting={detail} text={text} messages={messages} actions={tailorCv} />}
                {answerActions && <ApplicationAnswers key={`answers-${detail.row.id}-${answerActions.variant?.id ?? ""}`} posting={detail} text={text} messages={messages} actions={answerActions} />}
                {researchActions && <EmployerResearch key={`research-${detail.row.id}`} company={detail.row.company} companyKey={researchKey} messages={messages} actions={researchActions} />}
              </>
            }
            listName={shortlistOpen ? messages.shortlist.title : messages.marks.viewNames[settings.markView]}
            stepper={{ position: position < 0 ? undefined : position + 1, total: steps.length, onStep: stepTo }}
            menu={menu}
            onBack={backToList}
            onCompany={(company) => {
              setCompanyFilter(company);
              backToList();
            }}
          />}
        {shortlistOpen && (
          // Stays mounted behind the detail page, so that a run goes on and the page can step through the rows.
          <div hidden={detail !== undefined}>
            {listVariant ? (
              <ShortlistView
                key={listVariant.id}
                variant={listVariant}
                messages={messages}
                size={shortlistSize}
                onSize={changeShortlistSize}
                onOrder={setShortlistOrder}
                actions={{ jobs: rankable, postings: postingsById, onOpen: openDetail, master, profileVersion, settings: setup.aiTasks.settings, configured: setup.aiTasks.configured, providerFor: setup.aiTasks.providerFor, telemetry: telemetrySink, browserModel, loadText, store: shortlistStore, vectors: vectorStore, rerankCache, refine: refineShortlist, marking, rating: rating && listVariant ? rating : undefined, research: shortlistResearch, openPositions: openPositionStore, riskWeights: riskWeights.table, patterns: demotionPatterns, now }}
              />
            ) : (
              <p class="empty" data-part="choose-variant">{messages.shortlist.chooseVariant}</p>
            )}
          </div>
        )}
        {batchOpen && explain && loadText && known && (
          // Stays mounted behind the detail page, so that a running batch goes on while the user reads a posting.
          <div hidden={detail !== undefined || shortlistOpen}>
            <ExplanationBatch
              messages={messages}
              postings={batchPostings.map(({ row }) => ({ id: row.id, title: row.title, company: row.company }))}
              ticked={batchTickedCount}
              actions={explain}
              loadText={loadText}
              onScore={(postingId, variantId, score) => setFitScores((current) => new Map(current).set(scoreKey(postingId, variantId), score))}
            />
          </div>
        )}
        {!detail && !shortlistOpen && known && everything.length === 0 && <p class="empty">{messages.noJobs}</p>}
        {!detail && !shortlistOpen && known && everything.length > 0 && (
          shown.length === 0 ? (
            <p class="empty">{listed.length === 0 ? messages.marks.emptyList : messages.noJobsMatch}</p>
          ) : (
            <JobTable
              postings={shown}
              sort={settings.sort}
              messages={messages}
              actions={listActions}
              onOpen={openDetail}
              onSort={(key: SortKey) => changeSettings((current) => ({ ...current, sort: toggleSort(current.sort, key) }))}
              fit={fitInList}
              selection={batchOpen ? { selected: batchTicked, onToggle: (id) => setBatchTicked((current) => new Set(current.has(id) ? [...current].filter((other) => other !== id) : [...current, id])), label: ({ row }) => messages.explanationBatch.selectLabel(row.title) } : undefined}
            />
          )
        )}
        {credits.length > 0 && <SourceFooter credits={credits} messages={messages} />}
      </main>
      )}
      {settingsSection !== undefined && setup.view === "closed" && (
        <SettingsDialog
          messages={messages}
          initial={settingsSection}
          plugins={plugins}
          setup={setup}
          language={language}
          colorScheme={colorScheme}
          reach={reach}
          companies={{
            companies,
            systems,
            notice: companyNotice && { kind: companyNotice.kind, text: companyNotice.text(messages) },
            find,
            onAdd: addFoundCompany,
            onRemove: ({ system, slug }) => changeCompanies((current) => removeCompany(current, system, slug)),
            onExport: () => saveFile?.("companies.json", exportCompanies(latestCompanies.current)),
            onImport: importFile,
            onImportUnreadable: () => setCompanyNotice({ kind: "problem", text: (t) => t.companies.importFailed(t.companies.fileUnreadable) }),
          }}
          profile={profileStore ? { store: profileStore, session: profileSession.current, ...(newProfileId ? { newId: newProfileId } : {}) } : undefined}
          backup={plugins ? backup : undefined}
          browserModel={browserModel}
          applications={applicationStore !== undefined}
          patternStorage={storage}
          riskWeights={{ weights: riskWeights, onChange: changeRiskWeights }}
          telemetry={telemetryStore ? { store: telemetryStore, saveFile, now } : undefined}
          onReopenSetup={reopenSetup}
          onClose={() => {
            setPatternsRead((count) => count + 1);
            setSettingsSection(undefined);
          }}
        />
      )}
      {plugins && setup.view === "assistant" && (
        <SidePanel messages={messages} title={messages.setup.settingsOpen} onClose={setup.cancelSetup}>
          <SetupPanels setup={setup} plugins={plugins} messages={messages} testKey={testKey} onImportCompanies={importCompaniesForSetup} reach={reach} />
        </SidePanel>
      )}
    </div>
    </PrivacyProvider>
  );
}
