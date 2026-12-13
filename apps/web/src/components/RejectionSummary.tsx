import { type AiCallContext, acceptSuggestion, AI_PROVIDERS, DEFAULT_DEMOTION_WEIGHT, JobRadarError, MIN_REJECTIONS_FOR_SUMMARY, pendingSuggestions, planRejectionSummary, rejectionSummaryScope, summarizeRejections, type AiProvider, type AiTaskSetting, type Application, type BulkOperationPlan, type PatternSuggestion, type RejectionSummary as Summary, type RejectionTheme } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import type { AiKeyProvider } from "../ai-keys.js";
import type { AiTaskPlan } from "../ai-task-settings.js";
import { loadDemotionPatterns, saveDemotionPatterns } from "../demotion-pattern-store.js";
import { loadIgnoredSuggestions, saveIgnoredSuggestions } from "../ignored-suggestion-store.js";
import type { Messages } from "../i18n/en.js";
import type { KeyValueStore } from "../view-settings.js";
import { PrivacyLink } from "./PrivacyLink.js";
import { AI_CALLS } from "../ai-calls.js";

/** What the summary needs from the app: the rejection summary task as the user set it up. */
export interface RejectionSummaryActions {
  /** The task's setting, and whether it can run now. */
  setting: AiTaskSetting;
  plan: AiTaskPlan;
  /** The provider adapter with the key of this visit; undefined when the key is not in memory. */
  providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined;
  /** Where the demotion patterns and the ignored suggestions are kept; without it no suggestion is offered. */
  storage?: KeyValueStore | undefined;
  /** Called after a suggestion was accepted into the pattern list, so that the scores are calculated from the new list. */
  onPatternsChanged?: () => void;
}

interface RejectionSummaryProps {
  applications: readonly Application[];
  messages: Messages;
  actions: RejectionSummaryActions;
  /** Opens one application of the result in the log. */
  onOpen: (id: string) => void;
}

/** What the section says besides the result. `confirm`: the estimate is shown and nothing is sent before the user presses "Send and summarise". */
type Shown =
  | { name: "confirm"; plan: Exclude<BulkOperationPlan, { status: "disabled" }> }
  | { name: "running" }
  | { name: "notice"; message: string }
  | { name: "failed"; message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The AI summary of rejection patterns in the application log. Nothing happens on page load: the button only shows what
 * would be sent (how many rejected postings and saved excerpts, to which provider and model) and the estimated cost
 * against the limit of the task; the call is made when the user then presses "Send and summarise". With fewer
 * rejections than the minimum the press explains instead and sends nothing. The result lists the themes with the
 * applications each rests on, links to them, and is not saved. A theme may carry an inactive suggested pattern that the user accepts into the pattern list or ignores for good.
 */
export function RejectionSummary({ applications, messages, actions, onOpen }: RejectionSummaryProps) {
  const text = messages.rejectionSummary;
  const [shown, setShown] = useState<Shown | undefined>();
  const [result, setResult] = useState<Summary | undefined>();
  // The suggestions the user ignored, and what happened to the ones of this result (kept by key, so that a theme keeps its line after the answer).
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(() => new Set(loadIgnoredSuggestions(actions.storage).keys));
  const [outcome, setOutcome] = useState<ReadonlyMap<string, { kind: "accepted" | "ignored" | "failed"; message: string }>>(new Map());
  // Only the latest request counts; a slower earlier one, or one that finishes after the section went away, is dropped.
  const latest = useRef(0);
  useEffect(() => () => void (latest.current += 1), []);
  const scope = rejectionSummaryScope(applications);
  const providerName = messages.setup.dialog.aiTasks.providers[actions.setting.provider];
  const local = AI_PROVIDERS[actions.setting.provider].local;

  /** The press: explains when nothing can be sent, otherwise shows the estimate and waits. Makes no call. */
  const press = () => {
    latest.current += 1;
    setResult(undefined);
    setOutcome(new Map());
    if (!scope.enough) {
      setShown({ name: "notice", message: text.tooFew(scope.rejections, MIN_REJECTIONS_FOR_SUMMARY) });
      return;
    }
    const { plan } = actions;
    if (!plan.ready) {
      setShown({ name: "notice", message: plan.reason === "off" ? text.off : plan.reason === "not-set-up" ? text.notSetUp(providerName) : text.missingCapability(providerName) });
      return;
    }
    if (!actions.providerFor(plan.provider, AI_CALLS.rejectionSummary)) {
      setShown({ name: "notice", message: text.noKey(providerName) });
      return;
    }
    try {
      const planned = planRejectionSummary(actions.setting, { applications, uiLanguage: messages.locale });
      if (planned.status === "disabled") setShown({ name: "notice", message: text.off });
      else setShown({ name: "confirm", plan: planned });
    } catch (error) {
      setShown({ name: "failed", message: messageOf(error) });
    }
  };

  const send = () => {
    const { plan } = actions;
    if (!plan.ready || !scope.enough) return;
    const provider = actions.providerFor(plan.provider, AI_CALLS.rejectionSummary);
    if (!provider) {
      setShown({ name: "notice", message: text.noKey(providerName) });
      return;
    }
    const mine = (latest.current += 1);
    setShown({ name: "running" });
    summarizeRejections(provider, { model: actions.setting.model, applications, uiLanguage: messages.locale }).then(
      (summary) => {
        if (mine !== latest.current) return;
        setResult(summary);
        setOutcome(new Map());
        setShown(undefined);
      },
      (error: unknown) => {
        if (mine !== latest.current) return;
        setShown(error instanceof JobRadarError && error.code === "INVALID_MODEL_OUTPUT" ? { name: "notice", message: text.invalidAnswer } : { name: "failed", message: messageOf(error) });
      },
    );
  };

  const record = (key: string, kind: "accepted" | "ignored" | "failed", message: string) => setOutcome((current) => new Map(current).set(key, { kind, message }));

  /** Adds the suggestion to the list, switched on. Changes nothing when the stored list cannot be read or saved. */
  const accept = (suggestion: PatternSuggestion, theme: RejectionTheme) => {
    const stored = loadDemotionPatterns(actions.storage);
    if (stored.problem !== undefined) return record(suggestion.key, "failed", text.suggestion.unreadable(stored.problem));
    try {
      saveDemotionPatterns(actions.storage, acceptSuggestion(stored.list ?? [], suggestion, theme.title));
    } catch (error) {
      return record(suggestion.key, "failed", text.suggestion.failed(messageOf(error)));
    }
    record(suggestion.key, "accepted", text.suggestion.accepted(suggestion.label || theme.title));
    actions.onPatternsChanged?.();
  };

  const ignore = (suggestion: PatternSuggestion) => {
    const keys = [...ignored, suggestion.key];
    try {
      saveIgnoredSuggestions(actions.storage, keys);
    } catch (error) {
      return record(suggestion.key, "failed", text.suggestion.failed(messageOf(error)));
    }
    setIgnored(new Set(keys));
    record(suggestion.key, "ignored", text.suggestion.ignored);
  };

  const estimate = (plan: Extract<Shown, { name: "confirm" }>["plan"]): string => {
    const { costUsd, model } = plan.estimate;
    if (costUsd === undefined) return text.confirm.unknown(model);
    if (local) return text.confirm.local;
    return plan.status === "within-limit" ? text.confirm.within(messages.usd(costUsd), messages.usd(plan.limitUsd)) : text.confirm.above(messages.usd(costUsd), messages.usd(plan.limitUsd));
  };

  // A suggestion that was ignored earlier, or whose patterns are already in the list, is not offered again; one decided in this result keeps its line.
  const offered = new Set(
    result ? pendingSuggestions(result.themes, ignored, loadDemotionPatterns(actions.storage).list ?? []).flatMap(({ suggestion }) => (suggestion ? [suggestion.key] : [])) : [],
  );
  const suggestionBlock = (theme: RejectionTheme, suggestion: PatternSuggestion) => {
    const decided = outcome.get(suggestion.key);
    if (!decided && !offered.has(suggestion.key)) return null;
    return (
      <div class="notice" data-part="suggestion" data-usable={suggestion.usable} data-state={decided?.kind ?? "inactive"}>
        <h5>{text.suggestion.title}</h5>
        <p>
          <strong>{suggestion.label || theme.title}</strong>
        </p>
        <p class="detail-note">{text.suggestion.patterns}: <code>{suggestion.patterns.join(", ")}</code></p>
        <p class="detail-note">{text.suggestion.evidence(theme.applicationIds.length)}</p>
        {decided ? (
          <p role={decided.kind === "failed" ? "alert" : "status"} class={decided.kind === "failed" ? "problem" : "detail-note"} data-part="suggestion-outcome">
            {decided.message}
          </p>
        ) : (
          <>
            <p class="detail-note" data-part="suggestion-inactive">{text.suggestion.inactive}</p>
            {suggestion.usable ? (
              <p class="detail-note">{text.suggestion.weight(DEFAULT_DEMOTION_WEIGHT)}</p>
            ) : (
              <div class="problem" role="alert" data-part="suggestion-unusable">
                <p>{text.suggestion.unusable}</p>
                {suggestion.problems.map(({ pattern, code }) => (
                  <p key={pattern}>{text.suggestion.unusableLine(pattern, text.suggestion.reasons[code])}</p>
                ))}
              </div>
            )}
            <div class="mail-paste-actions">
              <button type="button" data-choice="accept-suggestion" disabled={!suggestion.usable} onClick={() => accept(suggestion, theme)}>
                {text.suggestion.accept}
              </button>
              <button type="button" class="plain" data-choice="ignore-suggestion" onClick={() => ignore(suggestion)}>
                {text.suggestion.ignore}
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  const busy = shown?.name === "running" || shown?.name === "confirm";
  return (
    <section class="rejection-summary" aria-label={text.title}>
      <h3>{text.title}</h3>
      <p class="detail-note">{text.intro}</p>
      <p class="detail-note" data-part="scope">
        {text.scope(scope.rejections)}
      </p>
      {shown?.name === "confirm" && (
        <section class="notice" role="alertdialog" aria-labelledby="rejection-summary-confirm" data-part="confirm">
          <h4 id="rejection-summary-confirm">{text.confirm.title}</h4>
          <p data-part="sends">{(local ? text.confirm.sendsLocal : text.confirm.sends)(providerName, actions.setting.model, scope.used, scope.excerpts)}</p>
          <p>{text.confirm.notSent}</p>
          <PrivacyLink messages={messages} />
          {scope.cut > 0 && <p>{text.confirm.cut(scope.used, scope.cut)}</p>}
          <p data-part="estimate" data-status={shown.plan.status}>
            {estimate(shown.plan)}
          </p>
          <div class="mail-paste-actions">
            <button type="button" data-choice="confirm" onClick={send}>
              {text.confirm.send}
            </button>
            <button type="button" class="plain" data-choice="decline" onClick={() => setShown(undefined)}>
              {text.confirm.cancel}
            </button>
          </div>
        </section>
      )}
      {shown?.name === "running" && (
        <p class="detail-note" role="status" data-part="running">
          {text.running}
        </p>
      )}
      {shown?.name === "notice" && (
        <p class="notice" role="status" data-part="notice">
          {shown.message}
        </p>
      )}
      {shown?.name === "failed" && (
        <p class="problem" role="alert" data-part="failed">
          {text.failed(shown.message)}
        </p>
      )}
      {result && (
        <section class="rejection-result" aria-label={text.result.title} data-part="result">
          <h4>{text.result.title}</h4>
          <p class="detail-note">{text.result.basis(result.used, result.model)}</p>
          {result.cut > 0 && <p class="detail-note">{text.result.cut(result.cut)}</p>}
          {result.themes.length === 0 ? (
            <p data-part="no-themes">{text.result.none}</p>
          ) : (
            <ol class="rejection-themes">
              {result.themes.map((theme, index) => (
                <li key={`${index}-${theme.title}`} data-part="theme">
                  <strong>{theme.title}</strong>
                  <p>{theme.summary}</p>
                  <p class="detail-note">
                    {text.result.relies}:{" "}
                    {theme.applicationIds.flatMap((id) => {
                      const application = applications.find((candidate) => candidate.id === id);
                      return application ? [application] : [];
                    }).map((application, position) => (
                      <span key={application.id}>
                        {position > 0 && ", "}
                        <button type="button" class="plain" data-application={application.id} aria-label={text.result.open(application.snapshot.company, application.snapshot.title)} onClick={() => onOpen(application.id)}>
                          {application.snapshot.company}: {application.snapshot.title}
                        </button>
                      </span>
                    ))}
                  </p>
                  {theme.suggestion && actions.storage && suggestionBlock(theme, theme.suggestion)}
                </li>
              ))}
            </ol>
          )}
          {result.dropped > 0 && <p class="detail-note">{text.result.dropped(result.dropped)}</p>}
          <p class="detail-note">{text.result.caution}</p>
        </section>
      )}
      <div class="mail-paste-actions">
        <button type="button" data-part="summarise" disabled={busy} onClick={press}>
          {text.button}
        </button>
      </div>
    </section>
  );
}
