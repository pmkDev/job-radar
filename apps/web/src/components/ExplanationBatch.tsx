import { AI_PROVIDERS, explainFit, explainFitCached, type AiProvider, type BulkOperationPlan } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import { AI_CALLS } from "../ai-calls.js";
import { planExplanationBatch, runExplanationBatch, type BatchFailure, type BatchPlan, type BatchPosting, type BatchProgress } from "../explanation-batch.js";
import type { TextLoader } from "../full-text.js";
import type { Messages } from "../i18n/en.js";
import type { ExplainActions } from "./ExplainFit.js";
import { PrivacyLink } from "./PrivacyLink.js";

interface ExplanationBatchProps {
  messages: Messages;
  /** The postings the batch explains: the ticked ones of the list, or all of them when none is ticked. */
  postings: readonly BatchPosting[];
  /** How many postings are ticked; 0 means the whole list. */
  ticked: number;
  actions: ExplainActions;
  /** Loads the full text of a posting; the batch loads each text it does not have yet before it plans. */
  loadText: TextLoader;
  /** Receives the score of a pair as soon as it is known (explained now, or already stored), so that the list can show it. */
  onScore: (postingId: string, variantId: string, score: number) => void;
}

type Phase =
  | { name: "idle" }
  | { name: "preparing" }
  | { name: "confirm"; plan: BatchPlan; cost: Extract<BulkOperationPlan, { status: "needs-confirmation" }> }
  | { name: "running"; progress: BatchProgress; cost: BulkOperationPlan | undefined; stopping: boolean }
  | { name: "done"; explained: number; stopped: boolean; remaining: number; failed: readonly BatchFailure[]; skipped: number }
  | { name: "blocked"; message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The batch explanation of the interesting view: one button that explains the fit of the listed (or ticked) postings for
 * the chosen role variants. Nothing runs before the button is pressed. The panel loads the missing texts, shows one
 * estimate for the whole batch and, above the task's limit, asks first; pairs that already have a valid stored
 * explanation are not sent again. The batch shows its progress, can be stopped, and keeps every explanation it made.
 * The planning and running logic is in `explanation-batch.ts`.
 */
export function ExplanationBatch({ messages, postings, ticked, actions, loadText, onScore }: ExplanationBatchProps) {
  const t = messages.explanationBatch;
  const { variants, master, setting, plan, providerFor, store, telemetry, profileVersion, embedder, judge } = actions;
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const controller = useRef<AbortController | undefined>(undefined);
  // The planning in flight, so that a restart waits for the one before it instead of running two plans side by side.
  const planning = useRef<Promise<unknown> | undefined>(undefined);
  const phaseName = useRef<Phase["name"]>("idle");
  phaseName.current = phase.name;
  useEffect(() => () => controller.current?.abort(), []);
  const providerName = messages.setup.dialog.aiTasks.providers[setting.provider];
  const chosen = variants.filter(({ id }) => !unchecked.has(id));
  const busy = phase.name === "preparing" || phase.name === "confirm" || phase.name === "running";
  const local = AI_PROVIDERS[setting.provider].local;
  const selectionKey = JSON.stringify([postings.map(({ id }) => id), chosen.map(({ id }) => id)]);

  // A plan or a confirmation belongs to the selection it was made for: when the selection changes, it is dropped.
  useEffect(() => {
    if (phaseName.current !== "preparing" && phaseName.current !== "confirm") return;
    controller.current?.abort();
    setPhase({ name: "idle" });
  }, [selectionKey]);
  // Scores belong to the profile version and the model they were made with: a batch of an older one stops, and what it still finishes is not shown.
  useEffect(() => {
    controller.current?.abort();
    if (phaseName.current === "preparing" || phaseName.current === "confirm") setPhase({ name: "idle" });
  }, [profileVersion, setting.model]);

  if (!master || variants.length === 0) return null;

  const blockedMessage = (): string | undefined => {
    if (!plan.ready) return plan.reason === "off" ? messages.explanation.off : plan.reason === "not-set-up" ? messages.explanation.notSetUp(providerName) : messages.explanation.missingCapability(providerName);
    return providerFor(plan.provider, AI_CALLS.explanation) ? undefined : messages.explanation.noKey(providerName);
  };

  const run = async (batch: BatchPlan, provider: AiProvider, signal: AbortSignal) => {
    const cache = store ? { store, profileVersion, ...(telemetry ? { telemetry: { sink: telemetry, provider: setting.provider } } : {}) } : undefined;
    setPhase({ name: "running", progress: { done: 0, total: batch.pairs.length }, cost: batch.cost, stopping: false });
    const outcome = await runExplanationBatch({
      pairs: batch.pairs,
      signal,
      onProgress: (progress) => setPhase((now) => (now.name === "running" ? { ...now, progress } : now)),
      onExplained: ({ postingId, variantId, score }) => {
        if (!signal.aborted) onScore(postingId, variantId, score);
      },
      explain: async ({ posting, variant, text }) => {
        const similarEmbedder = embedder?.();
        const judgeStage = judge?.();
        const options = { model: setting.model, variant, master, posting: { title: posting.title, company: posting.company, text }, uiLanguage: messages.locale, ...(similarEmbedder ? { similarity: { embedder: similarEmbedder } } : {}), ...(judgeStage ? { judge: judgeStage } : {}) };
        if (!cache) return { score: (await explainFit(provider, options)).score };
        const made = await explainFitCached(provider, options, { ...cache, postingId: posting.id });
        return { score: made.explanation.score, ...(made.cacheFailed ? { cacheFailed: true as const } : {}) };
      },
    });
    if (controller.current?.signal !== signal) return;
    setPhase({ name: "done", explained: outcome.explained.length, stopped: outcome.stopped, remaining: outcome.remaining, failed: [...batch.failures, ...outcome.failed], skipped: batch.stored.length });
  };

  const start = async () => {
    const reason = blockedMessage();
    if (reason !== undefined || !plan.ready) {
      setPhase({ name: "blocked", message: reason ?? "" });
      return;
    }
    const provider = providerFor(plan.provider, AI_CALLS.explanation);
    if (!provider) return;
    controller.current?.abort();
    const earlier = planning.current;
    const mine = new AbortController();
    controller.current = mine;
    setPhase({ name: "preparing" });
    let batch: BatchPlan;
    try {
      await earlier?.catch(() => undefined);
      if (mine.signal.aborted) {
        setPhase((now) => (now.name === "preparing" && controller.current === mine ? { name: "idle" } : now));
        return;
      }
      const planned = planExplanationBatch({ postings, variants: chosen, master, setting, uiLanguage: messages.locale, store, profileVersion, loadText, signal: mine.signal });
      planning.current = planned;
      batch = await planned;
    } catch (error) {
      if (!mine.signal.aborted) setPhase({ name: "blocked", message: messageOf(error) });
      return;
    }
    if (mine.signal.aborted) {
      setPhase((now) => (controller.current === mine && now.name === "preparing" ? { name: "idle" } : now));
      return;
    }
    for (const { postingId, variantId, score } of batch.stored) onScore(postingId, variantId, score);
    if (batch.cost === undefined || batch.pairs.length === 0) {
      setPhase({ name: "done", explained: 0, stopped: false, remaining: 0, failed: batch.failures, skipped: batch.stored.length });
      return;
    }
    if (batch.cost.status === "disabled") {
      setPhase({ name: "blocked", message: messages.explanation.off });
      return;
    }
    if (batch.cost.status === "needs-confirmation") {
      setPhase({ name: "confirm", plan: batch, cost: batch.cost });
      return;
    }
    await run(batch, provider, mine.signal);
  };

  const confirm = () => {
    if (phase.name !== "confirm") return;
    const provider = plan.ready ? providerFor(plan.provider, AI_CALLS.explanation) : undefined;
    const signal = controller.current?.signal;
    if (!provider || !signal) {
      setPhase({ name: "blocked", message: messages.explanation.noKey(providerName) });
      return;
    }
    void run(phase.plan, provider, signal);
  };

  const stop = () => {
    controller.current?.abort();
    setPhase((now) => (now.name === "running" ? { ...now, stopping: true } : now.name === "preparing" || now.name === "confirm" ? { name: "idle" } : now));
  };

  const toggleVariant = (id: string) => setUnchecked((now) => (now.has(id) ? new Set([...now].filter((other) => other !== id)) : new Set([...now, id])));
  const startDisabled = busy || postings.length === 0 || chosen.length === 0;
  const estimateLine = (cost: BulkOperationPlan | undefined) => {
    if (cost === undefined || cost.status === "disabled") return null;
    if (local) return <p class="detail-note" data-part="estimate">{t.local}</p>;
    return (
      <p class="detail-note" data-part="estimate" data-status={cost.status}>
        {cost.estimate.costUsd === undefined ? t.estimateUnknown(cost.estimate.model) : t.estimate(messages.usd(cost.estimate.costUsd), messages.usd(cost.limitUsd))}
      </p>
    );
  };

  return (
    <section class="explanation-batch" aria-label={t.heading} data-part="explanation-batch">
      <h3>{t.heading}</h3>
      <p class="detail-note">{t.intro}</p>
      <p class="detail-note" data-part="selection">{t.selectionHint(ticked)}</p>
      {variants.length > 1 && (
        <fieldset class="explanation-batch-variants" disabled={busy}>
          <legend>{t.variantsLegend}</legend>
          {variants.map((variant) => (
            <label key={variant.id}>
              <input type="checkbox" data-variant={variant.id} checked={!unchecked.has(variant.id)} onChange={() => toggleVariant(variant.id)} /> {variant.label}
            </label>
          ))}
        </fieldset>
      )}
      <div class="explanation-batch-actions">
        <button type="button" class="explain-batch" disabled={startDisabled} onClick={() => void start()}>
          {t.start(postings.length)}
        </button>
        {(phase.name === "running" || phase.name === "preparing" || phase.name === "confirm") && (
          <button type="button" class="stop-batch" disabled={phase.name === "running" && phase.stopping} onClick={stop}>
            {t.stop}
          </button>
        )}
      </div>
      {chosen.length === 0 && <p class="detail-note">{t.noVariantChosen}</p>}
      {postings.length === 0 && <p class="detail-note">{t.noPostings}</p>}
      {plan.ready && <PrivacyLink messages={messages} />}
      {phase.name === "preparing" && (
        <p class="detail-note" role="status">
          {t.preparing}
        </p>
      )}
      {phase.name === "confirm" && (
        <section class="notice explanation-cost" role="alertdialog" aria-labelledby="explanation-batch-cost-title">
          <h3 id="explanation-batch-cost-title">{t.confirmation.title}</h3>
          <p>{phase.cost.estimate.costUsd === undefined ? t.confirmation.reasons["price-unknown"] : t.confirmation.reasons["above-limit"]}</p>
          <ul>
            <li data-part="estimate">{phase.cost.estimate.costUsd === undefined ? t.confirmation.estimateUnknown : t.confirmation.estimate(messages.usd(phase.cost.estimate.costUsd))}</li>
            <li data-part="limit">{t.confirmation.limit(messages.usd(phase.cost.limitUsd))}</li>
            <li data-part="scope">{t.confirmation.scope(phase.plan.pairs.length, new Set(phase.plan.pairs.map(({ posting }) => posting.id)).size)}</li>
            {phase.plan.stored.length > 0 && <li data-part="skipped">{t.skipped(phase.plan.stored.length)}</li>}
          </ul>
          <div class="explanation-cost-actions">
            <button type="button" data-choice="confirm" onClick={confirm}>
              {t.confirmation.confirm}
            </button>
            <button type="button" data-choice="decline" onClick={() => setPhase({ name: "idle" })}>
              {t.confirmation.decline}
            </button>
          </div>
        </section>
      )}
      {phase.name === "running" && (
        <>
          {estimateLine(phase.cost)}
          <p class="detail-note" role="status" data-part="progress">
            {phase.stopping ? t.stopping : t.progress(phase.progress.done, phase.progress.total)}
          </p>
        </>
      )}
      {phase.name === "blocked" && (
        <p class="notice" role="status">
          {phase.message}
        </p>
      )}
      {phase.name === "done" && (
        <p class="detail-note" role="status" data-part="summary">
          {phase.stopped ? t.stopped(phase.explained, phase.remaining, phase.failed.length) : phase.explained > 0 ? t.summary(phase.explained, phase.failed.length) : phase.failed.length > 0 ? t.allFailed(phase.failed.length) : t.allStored}
        </p>
      )}
      {phase.name === "done" && phase.failed.length > 0 && (
        <section class="problem" data-part="failures">
          <h4>{t.failedHeading}</h4>
          <ul>
            {phase.failed.map((failure) => (
              <li key={`${failure.postingId}/${failure.variantId ?? ""}`}>{failure.variantId === undefined ? t.failedPosting(failure.title, failure.reason) : t.failedPair(failure.title, variants.find(({ id }) => id === failure.variantId)?.label ?? failure.variantId, failure.reason)}</li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
