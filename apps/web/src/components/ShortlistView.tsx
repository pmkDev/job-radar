import {
  DEFAULT_SHORTLIST_SIZE,
  JobRadarError,
  computeShortlist,
  datasetHints,
  planEmbedding,
  planReranking,
  RANK_STAGES,
  type AiProvider,
  type AiProviderId,
  type AiTaskSettings,
  type BulkOperationPlan,
  type JobSummary,
  type DemotionPattern,
  type OpenPositionStore,
  type ProfileMaster,
  type ProfileVariant,
  type RankedShortlistEntry,
  type RankStage,
  type RerankCache,
  type ResearchStore,
  type RiskWeightRow,
  type Shortlist,
  type ShortlistStore,
  type VectorStore,
  type AiCallContext,
  type AiTelemetrySink,
} from "@job-radar/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AiKeyProvider } from "../ai-keys.js";
import { aiTaskPlan } from "../ai-task-settings.js";
import type { BrowserModel } from "../browser-embedder.js";
import { embeddingTaskEmbedder } from "../embedding-task.js";
import type { TextLoader } from "../full-text.js";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import { labelOf } from "../ratings.js";
import { MAX_SHORTLIST_SIZE, parseShortlistSize, type ShortlistSizeProblem } from "../shortlist-size.js";
import { DatasetHints } from "./DatasetHints.js";
import { BrowserModelPanel } from "./BrowserModelPanel.js";
import { MarkControls, type MarkActions } from "./MarkControls.js";
import { RatingControl, type RatingActions } from "./RatingControl.js";
import { EmbeddingCostConfirmation } from "./EmbeddingCostConfirmation.js";
import { RerankCostConfirmation } from "./RerankCostConfirmation.js";
import { useShortlistRisk } from "./use-shortlist-risk.js";
import { AI_CALLS } from "../ai-calls.js";

/** One listed posting: the entry of the shortlist and, while the posting is loaded or marked, the posting itself. */
export interface ShortlistRow extends RankedShortlistEntry {
  /** The place in the shortlist (ordered by total), from 1, whatever the list and the filters leave on screen. */
  rank: number;
  posting: Posting | undefined;
}

/** What the view shows now, for the app: the ids of the shown postings in list order (for stepping in the detail view) and how many the shortlist holds before the list and the filters narrow it. */
export interface ShortlistOrder {
  ids: readonly string[];
  listed: number;
}

/** What the shortlist needs from the app. */
export interface ShortlistActions {
  /** The postings the app holds now; a posting without a summary (a snapshot) cannot be ranked. */
  jobs: readonly JobSummary[];
  /** Every posting of the radar by id, to open the detail page of a listed posting that is still loaded. */
  postings: ReadonlyMap<string, Posting>;
  onOpen: (posting: Posting) => void;
  master: ProfileMaster | undefined;
  profileVersion: number;
  /** The AI task settings of the user and the providers that are set up; the run reads the embedding and the reranking task. */
  settings: AiTaskSettings;
  configured: ReadonlySet<AiProviderId>;
  providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined;
  /** Receives the cache-hit records (zero cost) of the rerank and embedding caches; without it nothing is recorded. */
  telemetry?: AiTelemetrySink | undefined;
  /** The model that runs in the page; without it the embedding task cannot use it and the run goes without embeddings. */
  browserModel?: BrowserModel | undefined;
  /** Loads the full text of a posting by id; without it the run ranks postings by their listing alone. */
  loadText?: TextLoader | undefined;
  /** Where the last shortlist of each variant is kept; without it a shortlist is gone when the page closes. */
  store?: ShortlistStore | undefined;
  /** The vectors of the embeddings and the rerank results of earlier runs, so that a later run computes only new or changed postings. */
  vectors?: VectorStore | undefined;
  rerankCache?: RerankCache | undefined;
  /** Narrows the listed rows to what the chosen list, the filters and the search of the app show, keeping their order; without it every listed row is shown. */
  refine?: ((rows: readonly ShortlistRow[]) => readonly ShortlistRow[]) | undefined;
  /** The marks of a posting; without them the rows have none. */
  marking?: MarkActions | undefined;
  /** The ratings of a posting for the shortlist's variant; without them the rows have none. */
  rating?: RatingActions | undefined;
  /** The employer research kept per company and the history of open positions: the list is ordered by the total score from them. They are only read, so viewing the list never researches; without a research store every posting counts as not researched. */
  research?: ResearchStore | undefined;
  openPositions?: OpenPositionStore | undefined;
  /** The user's weight table of the employer risk; the defaults without one. */
  riskWeights?: readonly RiskWeightRow[] | undefined;
  /** The user's demotion patterns: those switched on demote the postings whose loaded text they match, by a capped penalty shown beside the risk. */
  patterns?: readonly DemotionPattern[] | undefined;
  /** The clock in milliseconds, for the age of a research result. */
  now?: (() => number) | undefined;
}

interface ShortlistViewProps {
  variant: ProfileVariant;
  messages: Messages;
  actions: ShortlistActions;
  /** How many of the kept postings the view shows, 1 to `MAX_SHORTLIST_SIZE`; `DEFAULT_SHORTLIST_SIZE` by default. */
  size?: number;
  /** Called with the valid length the user typed; without it the view has no length field. */
  onSize?: ((size: number) => void) | undefined;
  /** Called with the rows on screen whenever they change, and with undefined when the view goes away. */
  onOrder?: ((order: ShortlistOrder | undefined) => void) | undefined;
}

type StageProgress = { status: "waiting" } | { status: "running" } | { status: "skipped" } | { status: "done"; kept: number };

type NeedsConfirmation = Extract<BulkOperationPlan, { status: "needs-confirmation" }>;

/** The cost question a run waits on: the reranking step or the embedding step. */
type CostQuestion = { kind: "rerank"; plan: NeedsConfirmation; uncached: number } | { kind: "embedding"; plan: NeedsConfirmation; texts: number };

type Run =
  | { name: "idle" }
  | { name: "running"; stages: Record<RankStage, StageProgress> }
  | ({ name: "confirm"; stages: Record<RankStage, StageProgress> } & CostQuestion)
  | { name: "needs-model" }
  | { name: "cancelled" }
  | { name: "failed"; stage: RankStage | undefined; message: string; code: string };

const WAITING = Object.fromEntries(RANK_STAGES.map((stage) => [stage, { status: "waiting" }])) as Record<RankStage, StageProgress>;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cancelled(): JobRadarError {
  return new JobRadarError("CANCELLED", "The run was cancelled");
}

/** Whether the embedding task is on and runs on a model of the page (`browser`) or on a provider the user set up. */
function embeddingPlan(actions: ShortlistActions): "off" | "browser" | "provider" {
  const { enabled, provider } = actions.settings.embedding;
  if (!enabled) return "off";
  if (provider === "browser") return actions.browserModel === undefined ? "off" : "browser";
  return "provider";
}

/**
 * The shortlist of one role variant: a button that runs the whole matching pipeline on the postings the app holds, the
 * progress of each stage with a button to cancel, and the top of the ranking with its scores and labels. The last
 * shortlist is kept per variant and shown again on the next visit; a run replaces it only when it finishes, so a
 * cancelled or failed run leaves it intact. Nothing runs before the button is pressed. The component belongs to one
 * variant (the caller keys it by the variant's id); leaving it cancels a run that is going on.
 */
export function ShortlistView({ variant, messages, actions, size = DEFAULT_SHORTLIST_SIZE, onSize, onOrder }: ShortlistViewProps) {
  const t = messages.shortlist;
  const { store, master, jobs } = actions;
  const [shortlist, setShortlist] = useState<Shortlist | undefined>();
  const [reading, setReading] = useState(store !== undefined);
  const [readProblem, setReadProblem] = useState<string | undefined>();
  const [notStored, setNotStored] = useState(false);
  const [run, setRun] = useState<Run>({ name: "idle" });
  const [sizeText, setSizeText] = useState(String(size));
  const [sizeProblem, setSizeProblem] = useState<ShortlistSizeProblem | undefined>();
  const controller = useRef<AbortController | undefined>(undefined);
  const decision = useRef<((confirmed: boolean) => void) | undefined>(undefined);
  const currentStage = useRef<RankStage | undefined>(undefined);
  const alive = useRef(true);

  // Reading what is kept is all that happens when the view opens; it starts no run.
  useEffect(() => {
    alive.current = true;
    let current = true;
    if (store) {
      store.get(variant.id).then(
        (stored) => {
          if (!current) return;
          setShortlist(stored);
          setReading(false);
        },
        (error: unknown) => {
          if (!current) return;
          setReadProblem(messageOf(error));
          setReading(false);
        },
      );
    }
    return () => {
      current = false;
      alive.current = false;
      controller.current?.abort();
    };
  }, [store, variant.id]);

  const plan = embeddingPlan(actions);
  const running = run.name === "running" || run.name === "confirm";

  const start = async () => {
    if (running || !master) return;
    const { settings, providerFor, browserModel, loadText } = actions;
    setNotStored(false);
    let embedder;
    try {
      if (plan === "browser" && browserModel) {
        // The page's model is never downloaded by a run: the user starts that, and a run that finds it idle shows the step.
        const { status } = browserModel.state();
        if (status === "idle" || status === "failed") {
          setRun({ name: "needs-model" });
          return;
        }
        embedder = browserModel.embedder();
      } else if (plan === "provider") {
        embedder = embeddingTaskEmbedder(settings.embedding, providerFor);
      }
    } catch (error) {
      setRun({ name: "failed", stage: "dense", message: messageOf(error), code: error instanceof JobRadarError ? error.code : "UNKNOWN" });
      return;
    }
    const rerankTask = aiTaskPlan("reranking", settings, actions.configured);
    const provider = rerankTask.ready ? providerFor(rerankTask.provider, AI_CALLS.reranking) : undefined;
    const reranker = rerankTask.ready && provider ? { provider, model: rerankTask.model } : undefined;
    const abort = new AbortController();
    controller.current = abort;
    currentStage.current = undefined;
    let stages: Record<RankStage, StageProgress> = { ...WAITING };
    const show = (change: Partial<Record<RankStage, StageProgress>>) => {
      stages = { ...stages, ...change };
      if (alive.current && controller.current === abort) setRun({ name: "running", stages });
    };
    show({});
    // A plan above the task's limit, or without a price, waits for the user; the run goes on or stops that step by the answer.
    const ask = (question: CostQuestion): Promise<boolean> =>
      new Promise<boolean>((resolve, reject) => {
        decision.current = resolve;
        abort.signal.addEventListener("abort", () => reject(cancelled()), { once: true });
        if (alive.current) setRun({ name: "confirm", stages, ...question });
      }).finally(() => {
        decision.current = undefined;
        show({});
      });
    // Asked before the first embedding request of a provider, with the texts the vector store lacks (the browser model and Ollama cost nothing).
    const approveEmbedding = async (texts: readonly string[]): Promise<boolean> => {
      const estimate = planEmbedding(settings.embedding, texts);
      if (estimate.status === "disabled") return false;
      if (estimate.status === "within-limit") return true;
      return ask({ kind: "embedding", plan: estimate, texts: texts.length });
    };
    // Asked before the first reranking request, with the postings that need one.
    const approve = async (needed: readonly unknown[]): Promise<boolean> => {
      const estimate = planReranking(settings.reranking, needed.length, variant, { master });
      if (estimate.status === "disabled") return false;
      if (estimate.status === "within-limit") return true;
      return ask({ kind: "rerank", plan: estimate, uncached: needed.length });
    };
    try {
      const result = await computeShortlist(jobs, variant, {
        profileVersion: actions.profileVersion,
        // A run keeps more than is shown, so that a longer list needs no new run.
        size: MAX_SHORTLIST_SIZE,
        signal: abort.signal,
        bm25: { master },
        ...(embedder ? { dense: { embedder, master, ...(plan === "provider" ? { approve: approveEmbedding, ...(actions.telemetry ? { telemetry: { sink: actions.telemetry, provider: settings.embedding.provider, model: settings.embedding.model } } : {}) } : {}), ...(actions.vectors ? { store: actions.vectors } : {}) } } : {}),
        fusion: {},
        ...(loadText ? { fullText: { load: (job: { id: string }) => loadText(job.id) } } : {}),
        rerank: {
          master,
          ...(reranker ? { reranker, approve, ...(actions.telemetry ? { telemetry: actions.telemetry } : {}), ...(actions.rerankCache ? { cache: { store: actions.rerankCache, profileVersion: actions.profileVersion } } : {}) } : {}),
        },
        onStage: (event) => {
          if (event.status === "started") {
            currentStage.current = event.stage;
            show({ [event.stage]: { status: "running" } });
          } else show({ [event.stage]: event.status === "skipped" ? { status: "skipped" } : { status: "done", kept: event.kept } });
        },
      });
      if (!alive.current || controller.current !== abort) return;
      // The previous shortlist is replaced only now, by a finished run.
      setShortlist(result);
      setRun({ name: "idle" });
      if (store) {
        try {
          await store.put(result);
        } catch {
          if (alive.current) setNotStored(true);
        }
      } else setNotStored(true);
    } catch (error) {
      if (!alive.current || controller.current !== abort) return;
      if (error instanceof JobRadarError && error.code === "CANCELLED") setRun({ name: "cancelled" });
      else setRun({ name: "failed", stage: currentStage.current, message: messageOf(error), code: error instanceof JobRadarError ? error.code : "UNKNOWN" });
    } finally {
      if (controller.current === abort) controller.current = undefined;
    }
  };

  // The view says so at once; a batch that is on its way ends in the background and its outcome is not used.
  const cancel = () => {
    const abort = controller.current;
    if (!abort) return;
    controller.current = undefined;
    abort.abort();
    setRun({ name: "cancelled" });
  };
  const stageName = (stage: RankStage | undefined) => (stage === undefined ? undefined : t.stages[stage]);
  const canCompute = master !== undefined && jobs.length > 0 && !running && !reading;
  const when = shortlist ? new Intl.DateTimeFormat(messages.locale, { dateStyle: "medium", timeStyle: "short" }).format(Date.parse(shortlist.computedAt)) : "";
  const progress = run.name === "running" || run.name === "confirm" ? run.stages : undefined;
  // The page's model panel, shown where the run needs the user to start the download or while it goes on.
  const modelPanel = plan === "browser" && actions.browserModel && (run.name === "needs-model" || (progress?.dense.status === "running" && actions.browserModel.state().status !== "ready"));

  // The list is the best `size` of the kept entries, ordered by the total score; the app's list and filters then narrow it to the rows on screen.
  const entries = useMemo(() => shortlist?.entries ?? [], [shortlist]);
  const { ready: riskRead, rows: ranked } = useShortlistRisk(entries, actions, size);
  const listedRows = useMemo(() => ranked.map((row, index): ShortlistRow => ({ rank: index + 1, ...row, posting: actions.postings.get(row.entry.postingId) })), [ranked, actions.postings]);
  const rows = actions.refine ? actions.refine(listedRows) : listedRows;
  const order = rows.flatMap(({ posting }) => (posting ? [posting.row.id] : [])).join("\n");
  const listed = listedRows.length;
  const orderRef = useRef(onOrder);
  orderRef.current = onOrder;
  useEffect(() => {
    orderRef.current?.({ ids: order === "" ? [] : order.split("\n"), listed });
  }, [order, listed]);
  useEffect(() => () => orderRef.current?.(undefined), []);
  const changeSize = (text: string) => {
    setSizeText(text);
    const parsed = parseShortlistSize(text);
    if ("problem" in parsed) {
      setSizeProblem(parsed.problem);
      return;
    }
    setSizeProblem(undefined);
    if (parsed.size !== size) onSize?.(parsed.size);
  };
  const sizeProblemText = sizeProblem === undefined ? undefined : sizeProblem === "range" ? t.sizeProblems.range(MAX_SHORTLIST_SIZE) : t.sizeProblems[sizeProblem];
  // What the dataset lacks for this variant; computed from the ratings as they are, so a rating changes the hints at once.
  const { rating } = actions;
  const hints = useMemo(() => {
    if (!rating) return undefined;
    const rated = new Set(rating.labels.filter((label) => label.variantId === variant.id).map((label) => label.snapshot.id));
    const marked = [...actions.postings.values()].flatMap(({ row, mark }) => (mark ? [{ postingId: row.id, kind: mark.kind }] : []));
    return datasetHints({ ordered: ranked.map(({ entry }) => entry), rated, marked });
  }, [rating, variant.id, ranked, actions.postings]);
  const entriesById = useMemo(() => new Map(entries.map((entry) => [entry.postingId, entry])), [entries]);
  const patternsActive = actions.patterns?.some((pattern) => pattern.enabled) === true;
  const withControls = actions.marking !== undefined || actions.rating !== undefined;

  return (
    <section class="shortlist" data-variant={variant.id} aria-labelledby={`shortlist-${variant.id}`}>
      <h2 id={`shortlist-${variant.id}`}>{t.heading(variant.label)}</h2>
      <p class="setting-hint">{t.intro(size)}</p>
      {onSize && (
        <div class="shortlist-size" data-part="size">
          <label>
            {t.sizeLabel}{" "}
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_SHORTLIST_SIZE}
              step={1}
              value={sizeText}
              aria-invalid={sizeProblem !== undefined}
              aria-describedby={`shortlist-size-hint-${variant.id}`}
              onInput={(event) => changeSize(event.currentTarget.value)}
            />
          </label>
          <p class="setting-hint" id={`shortlist-size-hint-${variant.id}`}>
            {t.sizeHint(MAX_SHORTLIST_SIZE)}
          </p>
          {sizeProblemText !== undefined && (
            <p class="problem" role="alert" data-part="size-problem">
              {sizeProblemText}
            </p>
          )}
        </div>
      )}
      {plan === "off" && <p class="detail-note" data-part="embedding-off">{t.embeddingOff}</p>}
      <div class="shortlist-actions">
        <button type="button" data-action="compute-shortlist" onClick={() => void start()} disabled={!canCompute}>
          {shortlist ? t.computeAgain : t.compute}
        </button>
        {running && (
          <button type="button" data-action="cancel-shortlist" onClick={cancel}>
            {t.cancel}
          </button>
        )}
      </div>
      {jobs.length === 0 && <p class="detail-note" data-part="no-postings">{t.noPostings}</p>}
      {running && <p class="detail-note">{t.leaveNote}</p>}
      {progress && (
        <ol class="shortlist-progress" aria-label={t.progressLabel} data-part="progress">
          {RANK_STAGES.map((stage) => {
            const state = progress[stage];
            return (
              <li key={stage} data-stage={stage} data-status={state.status}>
                <span class="stage-name">{t.stages[stage]}</span>{" "}
                <span class="stage-status" role={state.status === "running" ? "status" : undefined}>
                  {state.status === "done" ? t.stageStatus.done(state.kept) : t.stageStatus[state.status]}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {run.name === "confirm" && run.kind === "rerank" && (
        <RerankCostConfirmation messages={messages} plan={run.plan} uncached={run.uncached} cached={0} onConfirm={() => decision.current?.(true)} onDecline={() => decision.current?.(false)} />
      )}
      {run.name === "confirm" && run.kind === "embedding" && (
        <EmbeddingCostConfirmation messages={messages} plan={run.plan} texts={run.texts} onConfirm={() => decision.current?.(true)} onDecline={() => decision.current?.(false)} />
      )}
      {run.name === "needs-model" && (
        <section class="notice shortlist-needs-model" data-part="needs-model" role="status">
          <h3>{t.needsModel.title}</h3>
          <p>{t.needsModel.text}</p>
        </section>
      )}
      {modelPanel && actions.browserModel && <BrowserModelPanel messages={messages} model={actions.browserModel} />}
      {run.name === "cancelled" && (
        <p class="notice" role="status" data-part="cancelled">
          {t.cancelled}
        </p>
      )}
      {run.name === "failed" && (
        <p class="problem" role="alert" data-part="failed" data-code={run.code} data-stage={run.stage}>
          {run.stage === undefined ? t.failedNoStage(run.message) : t.failed(stageName(run.stage) ?? run.stage, run.message)}
        </p>
      )}
      {readProblem !== undefined && (
        <p class="problem" role="alert">
          {t.readFailed(readProblem)}
        </p>
      )}
      {reading && <p class="detail-note">{t.loading}</p>}
      {shortlist === undefined && !reading && run.name === "idle" && <p class="empty" data-part="empty">{t.empty}</p>}
      {shortlist && riskRead && (
        <>
          <p class="detail-note" data-part="computed">
            {t.computed(when, shortlist.considered, shortlist.passedFilters)}
          </p>
          {!shortlist.reranker && (
            <p class="notice" data-part="rank-only">
              {t.rankOnly} {shortlist.noRerankerReason && t.rankOnlyReasons[shortlist.noRerankerReason]}
            </p>
          )}
          {shortlist.embeddingDeclined && <p class="notice" data-part="embedding-declined">{t.embeddingDeclined}</p>}
          {shortlist.failedBatches > 0 && <p class="notice" data-part="failed-batches">{t.failedBatches(shortlist.failedBatches)}</p>}
          {notStored && <p class="notice" data-part="not-stored">{t.notStored}</p>}
          {hints && rating && <DatasetHints hints={hints} variant={variant} messages={messages} rating={rating} entries={entriesById} postings={actions.postings} onOpen={actions.onOpen} />}
          {rows.length === 0 && listed > 0 && <p class="empty" data-part="no-rows-match">{t.noRowsMatch}</p>}
          {(rows.length > 0 || listed === 0) && (
          <div class="table-scroll" role="region" aria-label={t.tableLabel} tabIndex={0}>
            <table class="jobs shortlist-table">
              <thead>
                <tr>
                  <th scope="col">{t.columns.rank}</th>
                  <th scope="col">{t.columns.score}</th>
                  <th scope="col">{t.columns.label}</th>
                  <th scope="col">{t.columns.total}</th>
                  <th scope="col">{t.columns.posting}</th>
                  <th scope="col">{t.columns.link}</th>
                  {withControls && (
                    <th scope="col" class="unsortable">
                      {t.columns.mark}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ rank, entry, penalty, total, researched, patternPenalty, patternMatches, textLoaded, posting }) => {
                  return (
                    <tr
                      key={entry.postingId}
                      data-posting={entry.postingId}
                      data-label={entry.label}
                      data-mark={posting?.mark?.kind}
                      class={posting?.status === "gone" ? "gone" : undefined}
                      tabIndex={0}
                      onClick={(event) => {
                        if (posting && !(event.target as Element).closest("a, button, input, label, select, textarea")) actions.onOpen(posting);
                      }}
                      onKeyDown={(event) => {
                        if (posting && event.key === "Enter" && event.target === event.currentTarget) actions.onOpen(posting);
                      }}
                    >
                      <td class="rank">{rank}</td>
                      <td class="score" data-part="score">
                        <span aria-label={t.scoreOf(entry.score)}>{entry.score}</span>
                      </td>
                      <td class="label" data-part="label">
                        <span class="flag" data-label={entry.label}>
                          {t.labels[entry.label]}
                        </span>
                      </td>
                      <td class="total" data-part="total" data-researched={researched}>
                        <strong>{total}</strong>{" "}
                        {researched ? (
                          <span class="detail-note">{t.fitLess(entry.score, penalty)}</span>
                        ) : (
                          <span class="flag" data-part="not-researched" title={t.notResearchedHint}>{t.notResearched}</span>
                        )}
                        {patternPenalty > 0 && (
                          <>
                            {" "}
                            <span class="detail-note" data-part="pattern-penalty" title={patternMatches.map((match) => match.label).join(", ")}>
                              {t.patternLess(patternPenalty, patternMatches.map((match) => match.label))}
                            </span>
                          </>
                        )}
                        {patternsActive && !textLoaded && (
                          <>
                            {" "}
                            <span class="flag" data-part="pattern-text-not-loaded" title={t.patternTextNotLoadedHint}>{t.patternTextNotLoaded}</span>
                          </>
                        )}
                      </td>
                      <td class="title">
                        {posting ? (
                          <button type="button" class="link" data-action="open-posting" onClick={() => actions.onOpen(posting)}>
                            {entry.title}
                          </button>
                        ) : (
                          <span>{entry.title}</span>
                        )}
                        <span class="company">
                          {" "}
                          {entry.company}
                          {entry.locations[0] ? `, ${entry.locations[0]}` : ""}
                        </span>
                        {entry.textMissing && (
                          <span class="flag" data-part="text-missing" title={t.textMissingReasons[entry.textMissing]}>
                            {t.textMissing}
                          </span>
                        )}
                        {entry.unknownConditions && entry.unknownConditions.length > 0 && (
                          <span class="flag" data-part="unknown-conditions" title={t.unknownConditionsHint}>
                            {t.unknownConditions(entry.unknownConditions.map((condition) => t.conditionNames[condition]))}
                          </span>
                        )}
                        {!posting && <span class="detail-note"> ({t.gone})</span>}
                      </td>
                      <td class="link">
                        {entry.url && (
                          <a href={entry.url} target="_blank" rel="noopener noreferrer">
                            {t.openPosting}
                          </a>
                        )}
                      </td>
                      {withControls && (
                        <td class="marks">
                          {posting?.status === "gone" && <span class="note">{messages.marks.gone}</span>}
                          {posting && actions.marking && <MarkControls posting={posting} messages={messages} marking={actions.marking} />}
                          {posting && actions.rating && <RatingControl posting={posting} variant={variant} label={labelOf(actions.rating.labels, variant.id, posting.row.id)} messages={messages} actions={actions.rating} />}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}
        </>
      )}
    </section>
  );
}
