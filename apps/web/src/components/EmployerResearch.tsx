import {
  assessEmployer,
  planEmployerResearch,
  RESEARCHED_SIGNAL_IDS,
  RESEARCH_VALIDITY_DAYS,
  researchFreshness,
  type AiProvider,
  type AiTaskSetting,
  type BulkOperationPlan,
  type EmployerAssessment,
  type DisputeSignal,
  type EmployerSignal,
  type OpenPositionStore,
  AI_PROVIDERS,
  type AiCallContext,
} from "@job-radar/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AiKeyProvider } from "../ai-keys.js";
import type { AiTaskPlan } from "../ai-task-settings.js";
import type { Messages } from "../i18n/en.js";
import { AiPart } from "./AiPart.js";
import { PrivacyLink } from "./PrivacyLink.js";
import { AI_CALLS } from "../ai-calls.js";

/** What the research needs from the app: the research task as the user set it up, the history that feeds the growth signal, and where results are kept. */
export interface ResearchActions {
  setting: AiTaskSetting;
  plan: AiTaskPlan;
  /** The provider adapter with the key of this visit; undefined when the key is not in memory. */
  providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined;
  /** Whether `providerFor` can build the provider (a key is in memory); said before any press, without building an adapter. */
  canCall: (provider: AiKeyProvider) => boolean;
  /** The open-position history; undefined when the page has none. */
  openPositions: OpenPositionStore | undefined;
  now: () => number;
  /** Whether results are kept between visits (a research store exists); the panel says how long only then. */
  persisted: boolean;
  /** The result of this company found earlier (in this visit or in the research store), if any. */
  result: EmployerAssessment | undefined;
  /** Keeps a finished research for the company, in this visit and in the research store; called even when the page moved on while it ran, as the research was paid for. Resolves with whether it was stored for later visits. */
  onResult: (assessment: EmployerAssessment) => Promise<boolean>;
}

interface EmployerResearchProps {
  /** The company's name as the posting gives it. */
  company: string;
  /** The company's identity (`openPositionsKey`), under which its history and results are kept; undefined for a posting that names no company. */
  companyKey: string | undefined;
  messages: Messages;
  actions: ResearchActions;
}

/**
 * What the panel says besides the result. `confirm`: the user is asked first, because the estimate is above the limit of the
 * task (or has no price) or because a result exists and a new research would replace it.
 */
type Shown =
  | { name: "running" }
  | { name: "confirm"; plan: Exclude<BulkOperationPlan, { status: "disabled" }> }
  | { name: "failed"; message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why the research cannot run now, in the user's language, or undefined when it can; the panel says it before any press. */
function unavailableReason(t: Messages["research"], plan: AiTaskPlan, hasProvider: boolean, providerName: string): { reason: string; message: string } | undefined {
  if (!plan.ready) {
    const reason = plan.reason;
    return { reason, message: reason === "off" ? t.off : reason === "not-set-up" ? t.notSetUp(providerName) : t.missingCapability(providerName) };
  }
  return hasProvider ? undefined : { reason: "no-key", message: t.noKey(providerName) };
}

function planOf(setting: AiTaskSetting, company: string): BulkOperationPlan | undefined {
  try {
    return planEmployerResearch(setting, { company });
  } catch {
    return undefined;
  }
}

function SignalItem({ signal, messages }: { signal: EmployerSignal; messages: Messages }) {
  const t = messages.research;
  const name = messages.explanation.risk.signalNames[signal.id];
  if (signal.state === "unknown") {
    return (
      <li class="research-signal" data-signal={signal.id} data-state="unknown">
        <span class="statement-label">{name}</span> {messages.explanation.risk.unknown}. {t.unknownReasons[signal.reason]}
      </li>
    );
  }
  const { citation } = signal;
  return (
    <li class="research-signal" data-signal={signal.id} data-state="known">
      <p>
        <span class="statement-label">{name}</span> {t.findings[signal.finding] ?? signal.finding}
      </p>
      <p class="research-source">
        <span class="statement-label">{t.source}</span>{" "}
        <a href={citation.url} target="_blank" rel="noopener noreferrer">
          {citation.title}
        </a>{" "}
        <span class="research-retrieved">({t.retrieved(citation.retrievedOn)})</span>
      </p>
      <p class="research-quote">
        <span class="statement-label">{t.quote}</span> <q>{citation.quote}</q>
      </p>
    </li>
  );
}

function DisputeItem({ dispute, messages }: { dispute: DisputeSignal; messages: Messages }) {
  const t = messages.research;
  const name = t.disputes.kinds[dispute.kind];
  if (dispute.state === "unknown") {
    return (
      <li class="research-dispute" data-kind={dispute.kind} data-state="unknown">
        <span class="statement-label">{name}</span> {messages.explanation.risk.unknown}. {t.unknownReasons[dispute.reason]}
      </li>
    );
  }
  const { citation } = dispute;
  return (
    <li class="research-dispute" data-kind={dispute.kind} data-state="known" data-finding={dispute.finding}>
      <p>
        <span class="statement-label">{name}</span> {dispute.finding === "dispute" ? t.disputes.found : t.disputes.none}
      </p>
      <p class="research-source">
        <span class="statement-label">{t.source}</span>{" "}
        <a href={citation.url} target="_blank" rel="noopener noreferrer">
          {citation.title}
        </a>{" "}
        <span class="research-retrieved">({t.retrieved(citation.retrievedOn)})</span>
      </p>
      <p class="research-quote">
        <span class="statement-label">{t.quote}</span> <q>{citation.quote}</q>
      </p>
    </li>
  );
}

/** What a press costs, said before the press. */
function CostEstimate({ messages, plan }: { messages: Messages; plan: BulkOperationPlan }) {
  const text = messages.research.cost;
  if (plan.status === "disabled") return null;
  const { estimate } = plan;
  const sentence =
    estimate.costUsd === undefined
      ? text.beforeUnknown(estimate.model)
      : plan.status === "needs-confirmation"
        ? text.beforeAbove(messages.usd(estimate.costUsd), messages.usd(plan.limitUsd))
        : text.beforeWithin(messages.usd(estimate.costUsd), messages.usd(plan.limitUsd));
  return (
    <p class="detail-note research-estimate" data-part="research-estimate" data-status={plan.status}>
      {sentence}
    </p>
  );
}

function CostQuestion({ messages, plan, replaces, onConfirm, onDecline }: { messages: Messages; plan: Exclude<BulkOperationPlan, { status: "disabled" }>; replaces: string | undefined; onConfirm: () => void; onDecline: () => void }) {
  const text = messages.research.cost;
  const { estimate } = plan;
  return (
    <section class="notice research-cost" role="alertdialog" aria-labelledby="research-cost-title">
      <h3 id="research-cost-title">{replaces === undefined ? text.title : text.titleAgain}</h3>
      {plan.status === "needs-confirmation" && <p>{estimate.costUsd === undefined ? text.reasons["price-unknown"] : text.reasons["above-limit"]}</p>}
      {replaces !== undefined && <p data-part="research-replaces">{text.replaces(replaces)}</p>}
      <ul>
        <li data-part="research-estimate">{estimate.costUsd === undefined ? text.estimateUnknown : text.estimate(messages.usd(estimate.costUsd))}</li>
        <li data-part="research-limit">{text.limit(messages.usd(plan.limitUsd))}</li>
      </ul>
      <div class="research-cost-actions">
        <button type="button" data-choice="confirm" onClick={onConfirm}>
          {replaces === undefined ? text.confirm : text.confirmAgain}
        </button>
        <button type="button" data-choice="decline" onClick={onDecline}>
          {text.decline}
        </button>
      </div>
    </section>
  );
}

/**
 * The "Research employer" part of a posting's detail page: one button that researches this one company (never a list of
 * them), with the estimate of its cost shown before the press and a question when the estimate is above the task's limit;
 * declining the question sends nothing. The result lists each signal with the link, the quoted text and the retrieval date
 * of its source, or as unknown. A failed research is shown without taking away the result found earlier. While no size is
 * known the panel says that the weights for 50 to 250 employees are assumed.
 */
export function EmployerResearch({ company, companyKey, messages, actions }: EmployerResearchProps) {
  const t = messages.research;
  const { setting, plan, providerFor, canCall, openPositions, now, persisted, result, onResult } = actions;
  const [shown, setShown] = useState<Shown | undefined>();
  // Set when the last finished research could not be stored for later visits.
  const [notStored, setNotStored] = useState(false);
  // Only the latest request counts for what the panel says; a result is kept either way.
  const latest = useRef(0);
  useEffect(() => () => void (latest.current += 1), []);
  const providerName = messages.setup.dialog.aiTasks.providers[setting.provider];
  const unavailable = unavailableReason(t, plan, plan.ready && canCall(plan.provider), providerName);
  const named = company.trim() !== "" && companyKey !== undefined;
  const estimate = useMemo(() => (plan.ready && named ? planOf(setting, company) : undefined), [plan.ready, named, setting, company]);
  const size = result?.signals.find((signal) => signal.id === "size");
  const sizeKnown = size?.state === "known";
  const running = shown?.name === "running";
  const asking = shown?.name === "confirm";

  const run = (provider: AiProvider) => {
    if (companyKey === undefined) return;
    const mine = (latest.current += 1);
    setShown({ name: "running" });
    setNotStored(false);
    // The history feeds the growth signal; a history that cannot be read only means that signal is left out.
    const history = openPositions ? openPositions.entries(companyKey).catch(() => []) : Promise.resolve([]);
    history
      .then((entries) => assessEmployer(provider, { model: setting.model, company, history: entries, now }))
      .then(
        (assessment) => {
          const stored = onResult(assessment);
          if (mine === latest.current) {
            setShown(undefined);
            void stored.then((ok) => mine === latest.current && setNotStored(!ok));
          }
        },
        (error: unknown) => mine === latest.current && setShown({ name: "failed", message: messageOf(error) }),
      );
  };

  const research = () => {
    // Without a provider nothing is sent; the panel already says why.
    const provider = plan.ready ? providerFor(plan.provider, AI_CALLS.research) : undefined;
    if (!named || !provider) return;
    let costPlan: BulkOperationPlan;
    try {
      costPlan = planEmployerResearch(setting, { company });
    } catch (error) {
      latest.current += 1;
      setShown({ name: "failed", message: messageOf(error) });
      return;
    }
    // A new research replaces the result, so it is asked for even when the estimate is within the limit; declining keeps the result.
    if (costPlan.status === "needs-confirmation" || (result && costPlan.status !== "disabled")) {
      latest.current += 1;
      setShown({ name: "confirm", plan: costPlan });
      return;
    }
    run(provider);
  };

  const confirm = () => {
    const provider = plan.ready ? providerFor(plan.provider, AI_CALLS.research) : undefined;
    if (!provider) {
      setShown(undefined);
      return;
    }
    run(provider);
  };

  const age = result ? researchFreshness(result.researchedOn, now()) : undefined;
  const unknown = result ? result.signals.filter((signal) => signal.state === "unknown").length : 0;
  const risk = messages.explanation.risk;
  return (
    <AiPart class="employer-research" forceOpen={shown !== undefined || unavailable !== undefined} heading={t.heading} provider={named && !unavailable ? providerName : undefined} model={named && !unavailable ? setting.model : undefined} messages={messages}>
      {!named ? (
        <p class="detail-note">{t.noCompany}</p>
      ) : (
        <>
          <p class="detail-note">{t.intro(company)}</p>
          <p class="notice research-notice" data-part="research-notice">
            {t.notice}
          </p>
          {unavailable && (
            <p class="notice research-unavailable" id="research-unavailable" role="status" data-part="research-unavailable" data-reason={unavailable.reason}>
              {unavailable.message}
            </p>
          )}
          <div class="research-actions">
            <button type="button" class="research-employer" disabled={running || asking || unavailable !== undefined} aria-describedby={unavailable ? "research-unavailable" : undefined} onClick={research}>
              {result ? t.again : t.button}
            </button>
          </div>
          {!unavailable && <p class="detail-note">{t.sends(providerName, setting.model, company)}</p>}
          {!unavailable && <PrivacyLink messages={messages} />}
          {!unavailable && !AI_PROVIDERS[setting.provider].local && estimate && <CostEstimate messages={messages} plan={estimate} />}
          {shown?.name === "running" && (
            <p class="detail-note" role="status">
              {t.running}
            </p>
          )}
          {shown?.name === "confirm" && <CostQuestion messages={messages} plan={shown.plan} replaces={result?.researchedOn} onConfirm={confirm} onDecline={() => setShown(undefined)} />}
          {shown?.name === "failed" && (
            <p class="problem" role="alert">
              {t.failed(shown.message)}
            </p>
          )}
          {!sizeKnown && (
            <p class="detail-note research-size" data-size="assumed">
              {risk.sizeAssumed(risk.sizeClasses["50-250"])}
            </p>
          )}
          {result && (
            <div class="research-result">
              <ul class="research-signals">
                {RESEARCHED_SIGNAL_IDS.map((id) => {
                  const signal = result.signals.find((item) => item.id === id);
                  return signal ? <SignalItem key={id} signal={signal} messages={messages} /> : null;
                })}
              </ul>
              <p class="research-unknown">{t.signalsUnknown(unknown, result.signals.length)}</p>
              {result.disputes.length > 0 && (
                <div class="research-disputes">
                  <h4>{t.disputes.heading}</h4>
                  <ul class="research-dispute-list">
                    {result.disputes.map((dispute) => (
                      <DisputeItem key={dispute.kind} dispute={dispute} messages={messages} />
                    ))}
                  </ul>
                  <p class="research-unknown" data-part="research-disputes-unknown">
                    {t.disputes.unknown(result.disputes.filter((dispute) => dispute.state === "unknown").length, result.disputes.length)}
                  </p>
                  <p class="detail-note">{t.disputes.note}</p>
                </div>
              )}
              <p class="detail-note">{t.researchedOn(result.researchedOn)}</p>
              {age?.freshness === "stale" ? (
                <p class="notice research-stale" data-part="research-stale">
                  {t.stale(RESEARCH_VALIDITY_DAYS)}
                </p>
              ) : (
                persisted && !notStored && <p class="detail-note research-kept">{t.kept(RESEARCH_VALIDITY_DAYS)}</p>
              )}
              {notStored && (
                <p class="notice" role="status" data-part="research-not-stored">
                  {t.notStored}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </AiPart>
  );
}
