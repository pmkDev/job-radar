import {
  AI_PROVIDERS,
  explainFit,
  explainFitCached,
  explanationCacheKey,
  explanationKeyFor,
  explanationTextCut,
  findSkillFact,
  latestStoredExplanation,
  MAX_EXPLANATION_POSTING_CHARS,
  planExplanation,
  storedExplanation,
  type AiProvider,
  type AiTaskSetting,
  type BulkOperationPlan,
  type DemotionPattern,
  type EmployerAssessment,
  type Embedder,
  type ConfirmedSkill,
  type ExplainedStatement,
  type ExplanationStore,
  type FitExplanation,
  type JudgeCalibration,
  type ProfileMaster,
  type ProfileVariant,
  type RiskWeightRow,
  type AiCallContext,
  type AiTelemetrySink,
} from "@job-radar/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AiKeyProvider } from "../ai-keys.js";
import type { AiTaskPlan } from "../ai-task-settings.js";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import { labelOf } from "../ratings.js";
import { RatingControl, type RatingActions } from "./RatingControl.js";
import { RiskBreakdown } from "./RiskBreakdown.js";
import { SuggestedSkills } from "./SuggestedSkills.js";
import type { TextState } from "./use-full-text.js";
import type { OpenPositionsState } from "./use-open-positions.js";
import { AiPart } from "./AiPart.js";
import { PrivacyLink } from "./PrivacyLink.js";
import { AI_CALLS } from "../ai-calls.js";

/** What `explainFit` needs for the judge stage. */
export interface JudgeStage {
  provider: AiProvider;
  setting: AiTaskSetting;
  calibration: JudgeCalibration;
}

/** What the explanation needs from the app: the profile and the explanation task as the user set it up. */
export interface ExplainActions {
  variants: readonly ProfileVariant[];
  /** The master profile the variants' fact ids refer to; undefined while no profile is saved. */
  master: ProfileMaster | undefined;
  /** The explanation task's setting, and whether it can run now. */
  setting: AiTaskSetting;
  plan: AiTaskPlan;
  /** The provider adapter with the key of this visit; undefined when the key is not in memory. */
  providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined;
  /** Receives a cache-hit record (zero cost) when a press is answered by a stored explanation; without it nothing is recorded. */
  telemetry?: AiTelemetrySink | undefined;
  /** Where finished explanations are kept; undefined when the page has none, so that every press asks the provider. */
  store?: ExplanationStore | undefined;
  /** The version of the saved profile, part of what decides whether a stored explanation is still valid. */
  profileVersion: number;
  /** Rating the posting for a variant, the same actions and labels as the list and the detail view; undefined where this view cannot rate. */
  rating?: RatingActions | undefined;
  /**
   * Adds a skill the user confirmed to the saved profile (raising its version, so that this view's `profileVersion` and
   * `master` change and the verdict reads as stale). Undefined where the profile cannot be changed from this view: the
   * suggested skills are then not shown, as they could not be confirmed.
   */
  confirmSkill?: ((skill: string) => Promise<ConfirmedSkill>) | undefined;
  /**
   * The embedder of the embedding task, asked at the moment of a press: the model of the same setting that matching uses,
   * or undefined when that task is off, not set up or its page model is not ready (a press never starts a download). Statements
   * the synonym list cannot decide are then compared by similarity; without it they stay unmarked.
   */
  embedder?: (() => Embedder | undefined) | undefined;
  /**
   * The judge stage for borderline statements, asked at the moment of a press: the judge task's provider and setting and
   * the calibration state, or undefined when the task is off or its provider is not set up. While the judge is not
   * calibrated no call is made, and borderline statements are "similar" with a note.
   */
  judge?: (() => JudgeStage | undefined) | undefined;
}

interface ExplainFitProps {
  posting: Posting;
  /** The posting's full text; the explanation runs on it and its quotes are checked against it. */
  text: TextState;
  messages: Messages;
  actions: ExplainActions;
  /** The company's open-position history, which feeds the growth signal; none while it is not read or the app has no history. */
  openPositions?: OpenPositionsState | undefined;
  /** The employer research of the posting's company in this visit, which feeds the size, funding, layoffs and rating signals; none when it was not made. */
  research?: EmployerAssessment | undefined;
  /** The weight table of the employer risk in force (the user's, or the defaults when none is given). */
  weights?: readonly RiskWeightRow[] | undefined;
  /** The user's demotion patterns: those switched on are matched against the posting's text and shown apart from the risk. */
  patterns?: readonly DemotionPattern[] | undefined;
  /**
   * A request from elsewhere on the page (the ATS check of the CV editor) to explain the posting for one variant: it counts once
   * per `count` that is higher than the one this view started with, and does nothing for a variant that already has a valid verdict.
   */
  request?: { count: number; variantId: string | undefined } | undefined;
}

/** What the panel says besides the verdicts. `confirm`: the estimate is above the limit of the task (or has no price), and the user is asked first. */
type Shown =
  | { name: "running" }
  | { name: "confirm"; variant: ProfileVariant; plan: Extract<BulkOperationPlan, { status: "needs-confirmation" }> }
  | { name: "blocked"; message: string }
  | { name: "failed"; message: string };

/** A verdict the panel holds, with the key it was made or found under. It is current while that is the key of its variant, and shown as out of date while only the profile version in the key differs (`base`). */
interface Verdict {
  key: string;
  /** The key without the profile version: what must still be the same for an old verdict to be shown as out of date. */
  base: string;
  explanation: FitExplanation;
  /** Found in the store: no request was made. */
  stored: boolean;
  /** Made now, but could not be stored. */
  notStored: boolean;
}

/** The plan of one variant's call, or undefined when it cannot be made (the press then says why). */
function estimateOf(setting: AiTaskSetting, options: Parameters<typeof planExplanation>[1]): BulkOperationPlan | undefined {
  try {
    return planExplanation(setting, options);
  } catch {
    return undefined;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function Statement({ statement, messages }: { statement: ExplainedStatement; messages: Messages }) {
  const text = messages.explanation;
  return (
    <li class="statement" data-status={statement.status}>
      <p class="statement-requirement">
        {statement.requirement}
        {statement.status === "supported" && (
          <span class="flag supported" title={text.supportedReason}>
            {text.supported}
          </span>
        )}
        {statement.status === "similar" && (
          <span class="flag similar" title={text.similarReason}>
            {text.similar}
          </span>
        )}
        {statement.note === "not-fully-checked" && (
          <span class="flag not-fully-checked" data-part="note" title={text.notFullyCheckedReason}>
            {text.notFullyChecked}
          </span>
        )}
        {statement.status === "unsupported" && (
          <span class="flag unsupported" title={statement.problems.map((problem) => text.unsupportedReasons[problem]).join(" ")}>
            {text.unsupported}
          </span>
        )}
      </p>
      <p class="statement-quote">
        <span class="statement-label">{text.quote}</span> <q>{statement.quote}</q>
      </p>
      <p class="statement-fact">
        <span class="statement-label">{text.fact}</span> {statement.factText ?? text.factUnknown}
      </p>
      {statement.status === "unsupported" && <p class="statement-problems">{statement.problems.map((problem) => text.unsupportedReasons[problem]).join(" ")}</p>}
    </li>
  );
}

/** Must-haves count fully, nice-to-haves in a softer variant of the same coding. */
type Tier = "must" | "nice";

/** The mark in front of a met or missing list: an icon for the eye. The heading's own words say what it is, so the icon is decorative and screen readers hear nothing twice. */
function Marker({ kind }: { kind: "met" | "missing" | "check" }) {
  return (
    <span class="req-marker" data-kind={kind} aria-hidden="true">
      {kind === "met" ? "✓" : kind === "missing" ? "✗" : "!"}
    </span>
  );
}

function StatementList({ title, tier, statements, messages }: { title: string; tier: Tier; statements: readonly ExplainedStatement[]; messages: Messages }) {
  // A list holding a statement the profile does not support is not shown as met: neutral marker, and the statement itself is not green.
  const kind = statements.some((statement) => statement.status === "unsupported") ? "check" : "met";
  return (
    <section class="explanation-part requirements" data-kind={kind} data-tier={tier}>
      <h4>
        <Marker kind={kind} /> {title}
      </h4>
      {statements.length === 0 ? (
        <p class="detail-note">{messages.explanation.none}</p>
      ) : (
        <ul class="statements">
          {statements.map((statement, index) => (
            <Statement key={index} statement={statement} messages={messages} />
          ))}
        </ul>
      )}
    </section>
  );
}

function MissingList({ title, tier, items, messages }: { title: string; tier: Tier; items: readonly string[]; messages: Messages }) {
  return (
    <section class="explanation-part requirements" data-kind="missing" data-tier={tier}>
      <h4>
        <Marker kind="missing" /> {title}
      </h4>
      {items.length === 0 ? (
        <p class="detail-note">{messages.explanation.none}</p>
      ) : (
        <ul>
          {items.map((item, index) => (
            <li key={index}>
              <span aria-hidden="true">✗</span> {item}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface VerdictPanelProps {
  posting: Posting;
  variant: ProfileVariant;
  verdict: Verdict;
  openPositions: OpenPositionsState | undefined;
  rating: RatingActions | undefined;
  research: EmployerAssessment | undefined;
  weights: readonly RiskWeightRow[] | undefined;
  patterns: readonly DemotionPattern[] | undefined;
  /** The posting's text the verdict was made on. */
  postingText: string | undefined;
  /** The skills the profile lists now; a suggested skill among them is not offered. */
  master: ProfileMaster;
  /** Set while the verdict was made for an earlier profile: the skills added since (maybe none known), which the note names. */
  stale: { skills: readonly string[] } | undefined;
  onConfirmSkill: ((skill: string) => Promise<void>) | undefined;
  messages: Messages;
}

function VerdictPanel({ posting, variant, verdict, openPositions, rating, research, weights, patterns, postingText, master, stale, onConfirmSkill, messages }: VerdictPanelProps) {
  const text = messages.explanation;
  const { explanation } = verdict;
  return (
    <section class="explanation-result" aria-label={text.result(variant.label)} data-variant={variant.id} data-stale={stale ? "true" : undefined}>
      <h3>{text.result(variant.label)}</h3>
      {stale && (
        <p class="notice" role="status" data-part="stale">
          {text.stale(stale.skills)}
        </p>
      )}
      <section class="fit-score" aria-label={text.fitScore} data-part="fit-score">
        <h4>{text.fitScore}</h4>
        <p class="explanation-score">{text.score(explanation.score)}</p>
      </section>
      <RiskBreakdown fit={explanation.score} openPositions={openPositions} research={research} weights={weights} patterns={patterns ? { list: patterns, text: postingText } : undefined} messages={messages} />
      <StatementList tier="must" title={text.mustHavesMet} statements={explanation.mustHavesMet} messages={messages} />
      <MissingList tier="must" title={text.mustHavesMissing} items={explanation.mustHavesMissing} messages={messages} />
      <StatementList tier="nice" title={text.niceToHavesMet} statements={explanation.niceToHavesMet} messages={messages} />
      <MissingList tier="nice" title={text.niceToHavesMissing} items={explanation.niceToHavesMissing} messages={messages} />
      {onConfirmSkill && <SuggestedSkills suggestions={explanation.suggestedSkills.filter(({ skill }) => !findSkillFact(master, skill))} messages={messages} onConfirm={onConfirmSkill} />}
      <section class="explanation-part">
        <h4>{text.impression}</h4>
        <p>{explanation.impression}</p>
      </section>
      {explanation.textCut && <p class="notice">{text.textCut(MAX_EXPLANATION_POSTING_CHARS)}</p>}
      {[...explanation.mustHavesMet, ...explanation.niceToHavesMet].some((statement) => statement.status === "unchecked") && <p class="detail-note">{text.unchecked}</p>}
      {rating && (
        <section class="explanation-part explanation-rating" aria-label={text.rating.heading} data-part="rating">
          <h4>{text.rating.heading}</h4>
          <RatingControl posting={posting} variant={variant} label={labelOf(rating.labels, variant.id, posting.row.id)} messages={messages} actions={rating} />
          <p class="detail-note">{text.rating.hint}</p>
        </section>
      )}
      {verdict.stored && <p class="detail-note">{text.stored}</p>}
      {verdict.notStored && <p class="detail-note">{text.notStored}</p>}
    </section>
  );
}

/** What a press costs, said before the press: the estimate against the limit, or that a local model costs nothing. */
function CostEstimate({ messages, variant, plan, many }: { messages: Messages; variant: ProfileVariant; plan: BulkOperationPlan; many: boolean }) {
  const text = messages.explanation.cost;
  if (plan.status === "disabled") return null;
  const { estimate } = plan;
  const sentence =
    estimate.costUsd === undefined
      ? text.beforeUnknown(estimate.model)
      : plan.status === "needs-confirmation"
        ? text.beforeAbove(messages.usd(estimate.costUsd), messages.usd(plan.limitUsd))
        : text.beforeWithin(messages.usd(estimate.costUsd), messages.usd(plan.limitUsd));
  return (
    <p class="detail-note explanation-estimate" data-part="estimate" data-variant={variant.id} data-status={plan.status}>
      {many ? `${variant.label}: ${sentence}` : sentence}
    </p>
  );
}

function CostQuestion({ messages, plan, onConfirm, onDecline }: { messages: Messages; plan: Extract<BulkOperationPlan, { status: "needs-confirmation" }>; onConfirm: () => void; onDecline: () => void }) {
  const text = messages.explanation.cost;
  const { estimate } = plan;
  return (
    <section class="notice explanation-cost" role="alertdialog" aria-labelledby="explanation-cost-title">
      <h3 id="explanation-cost-title">{text.title}</h3>
      <p>{estimate.costUsd === undefined ? text.reasons["price-unknown"] : text.reasons["above-limit"]}</p>
      <ul>
        <li data-part="estimate">{estimate.costUsd === undefined ? text.estimateUnknown : text.estimate(messages.usd(estimate.costUsd))}</li>
        <li data-part="limit">{text.limit(messages.usd(plan.limitUsd))}</li>
      </ul>
      <div class="explanation-cost-actions">
        <button type="button" data-choice="confirm" onClick={onConfirm}>
          {text.confirm}
        </button>
        <button type="button" data-choice="decline" onClick={onDecline}>
          {text.decline}
        </button>
      </div>
    </section>
  );
}

/**
 * The "Explain fit" part of a posting's detail page: one button per role variant that asks the explanation task about
 * this one posting, and the verdict it returns. Nothing runs before a button is pressed. A finished verdict is stored
 * and shown again, without a call, while the posting's text, the profile version, the variant, the prompt version and
 * the model are the same; a verdict made for an earlier profile version is still shown, marked as out of date, and its variant offers a new
 * explanation; one made for another text, variant or model is never shown. A task that is switched off, or whose provider is not set up, answers the press with the reason and
 * sends nothing, and a press whose estimate is above the task's limit asks first.
 */
export function ExplainFit({ posting, text, messages, actions, openPositions, research, weights, patterns, request }: ExplainFitProps) {
  const t = messages.explanation;
  const { variants, master, setting, plan, providerFor, store, telemetry, profileVersion, rating, confirmSkill, embedder, judge } = actions;
  const [shown, setShown] = useState<Shown | undefined>();
  // The skill the user confirmed last: the verdict it was suggested in is out of date from then on, and this says why.
  const [added, setAdded] = useState<{ skill: string; version: number; listed: boolean } | undefined>();
  // Every skill confirmed since the last explanation: the verdicts still shown were made without them.
  const [addedSkills, setAddedSkills] = useState<readonly string[]>([]);
  const [verdicts, setVerdicts] = useState<Readonly<Record<string, Verdict>>>({});
  // Only the latest request counts; a slower earlier one, or one that finishes after the page moved on, is dropped.
  const latest = useRef(0);
  useEffect(() => () => void (latest.current += 1), []);
  const providerName = messages.setup.dialog.aiTasks.providers[setting.provider];
  const noText = text.name === "unavailable";
  const ready = text.name === "ready";
  const postingText = text.name === "ready" ? text.text : undefined;
  const model = setting.model;

  /** What decides whether a stored verdict is valid now, per variant. Undefined while there is nothing to explain yet. */
  const cache = store !== undefined ? { store, postingId: posting.row.id, profileVersion, ...(telemetry ? { telemetry: { sink: telemetry, provider: setting.provider } } : {}) } : undefined;
  // The estimate of each variant's call, shown before any press; the same planning the press itself uses. Local models cost nothing.
  const local = AI_PROVIDERS[setting.provider].local;
  const estimates = useMemo(() => {
    if (!plan.ready || !master || postingText === undefined) return undefined;
    return new Map(variants.map((variant) => [variant.id, estimateOf(setting, { variant, master, posting: { title: posting.row.title, company: posting.row.company, text: postingText }, uiLanguage: messages.locale })]));
  }, [plan.ready, master, posting.row.title, posting.row.company, postingText, setting, variants, messages.locale]);
  const keys = useMemo(() => {
    if (postingText === undefined) return undefined;
    const sent = { title: posting.row.title, company: posting.row.company, text: postingText };
    return new Map(variants.map((variant) => [variant.id, explanationCacheKey(explanationKeyFor({ postingId: posting.row.id, profileVersion }, { model, variant, posting: sent }))]));
  }, [posting.row.id, postingText, profileVersion, model, variants]);
  // The same keys without the profile version, which tell an out-of-date verdict of this posting and variant from one of another text or model.
  const bases = useMemo(() => {
    if (postingText === undefined) return undefined;
    const sent = { title: posting.row.title, company: posting.row.company, text: postingText };
    return new Map(variants.map((variant) => [variant.id, explanationCacheKey({ ...explanationKeyFor({ postingId: posting.row.id, profileVersion }, { model, variant, posting: sent }), profileVersion: 0 })]));
  }, [posting.row.id, postingText, model, variants]);

  // Opening the posting looks up what is stored for each variant; it makes no request to a provider.
  useEffect(() => {
    if (!cache || postingText === undefined || !keys) return;
    let current = true;
    for (const variant of variants) {
      const key = keys.get(variant.id);
      const base = bases?.get(variant.id);
      if (key === undefined || base === undefined) continue;
      const sent = { model, variant, posting: { title: posting.row.title, company: posting.row.company, text: postingText } };
      storedExplanation(cache, sent).then(async (explanation) => {
        if (!current) return;
        if (explanation) {
          setVerdicts((held) => (held[variant.id]?.key === key ? held : { ...held, [variant.id]: { key, base, explanation, stored: true, notStored: false } }));
          return;
        }
        // None for this profile version: the last one stored for an earlier version is shown as out of date, unless the panel holds a verdict already.
        const earlier = await latestStoredExplanation(cache, sent);
        if (current && earlier) {
          const earlierKey = explanationCacheKey({ ...explanationKeyFor(cache, sent), profileVersion: earlier.profileVersion });
          setVerdicts((held) => (held[variant.id] ? held : { ...held, [variant.id]: { key: earlierKey, base, explanation: earlier.explanation, stored: true, notStored: false } }));
        }
      });
    }
    return () => {
      current = false;
    };
  }, [store, posting.row.id, postingText, profileVersion, model, variants]);

  /** The verdict that is valid now. */
  const verdictOf = (variant: ProfileVariant): Verdict | undefined => {
    const held = verdicts[variant.id];
    return held !== undefined && held.key === keys?.get(variant.id) ? held : undefined;
  };
  /** The verdict held for an earlier profile version of the same posting text, variant and model: shown, but as out of date. */
  const staleVerdictOf = (variant: ProfileVariant): Verdict | undefined => {
    const held = verdicts[variant.id];
    return held !== undefined && held.key !== keys?.get(variant.id) && held.base === bases?.get(variant.id) ? held : undefined;
  };

  const confirmSuggested = confirmSkill
    ? async (skill: string) => {
        const result = await confirmSkill(skill);
        setAdded({ skill, version: result.profile.profileVersion, listed: !result.added });
        if (result.added) setAddedSkills((skills) => (skills.includes(skill) ? skills : [...skills, skill]));
      }
    : undefined;

  const run = (variant: ProfileVariant, provider: AiProvider, sentText: string, key: string | undefined) => {
    if (!master) return;
    const mine = (latest.current += 1);
    setAdded(undefined);
    setAddedSkills([]);
    setShown({ name: "running" });
    const similarEmbedder = embedder?.();
    const judgeStage = judge?.();
    const options = { model, variant, master, posting: { title: posting.row.title, company: posting.row.company, text: sentText }, uiLanguage: messages.locale, ...(similarEmbedder ? { similarity: { embedder: similarEmbedder } } : {}), ...(judgeStage ? { judge: judgeStage } : {}) };
    const made = cache ? explainFitCached(provider, options, cache) : explainFit(provider, options).then((explanation) => ({ explanation, cached: false, cacheFailed: undefined }));
    made.then(
      ({ explanation, cached, cacheFailed }) => {
        if (mine !== latest.current) return;
        if (key !== undefined) setVerdicts((held) => ({ ...held, [variant.id]: { key, base: bases?.get(variant.id) ?? key, explanation, stored: cached, notStored: cacheFailed === true } }));
        setShown(undefined);
      },
      (error: unknown) => mine === latest.current && setShown({ name: "failed", message: messageOf(error) }),
    );
  };

  const explain = (variant: ProfileVariant) => {
    if (!master || text.name !== "ready") return;
    const provider = plan.ready ? providerFor(plan.provider, AI_CALLS.explanation) : undefined;
    if (!plan.ready || !provider) {
      latest.current += 1;
      const reason = !plan.ready ? (plan.reason === "off" ? t.off : plan.reason === "not-set-up" ? t.notSetUp(providerName) : t.missingCapability(providerName)) : t.noKey(providerName);
      setShown({ name: "blocked", message: reason });
      return;
    }
    // The cost guard: the one call is estimated like a bulk one, and above the limit of the task (or without a price) the user is asked first.
    let costPlan: BulkOperationPlan;
    try {
      costPlan = planExplanation(setting, { variant, master, posting: { title: posting.row.title, company: posting.row.company, text: text.text }, uiLanguage: messages.locale });
    } catch (error) {
      latest.current += 1;
      setShown({ name: "failed", message: messageOf(error) });
      return;
    }
    if (costPlan.status === "needs-confirmation") {
      latest.current += 1;
      setShown({ name: "confirm", variant, plan: costPlan });
      return;
    }
    run(variant, provider, text.text, keys?.get(variant.id));
  };

  const confirm = () => {
    if (shown?.name !== "confirm" || text.name !== "ready") return;
    const provider = plan.ready ? providerFor(plan.provider, AI_CALLS.explanation) : undefined;
    if (!provider) {
      setShown({ name: "blocked", message: t.noKey(providerName) });
      return;
    }
    run(shown.variant, provider, text.text, keys?.get(shown.variant.id));
  };

  // A request that was already made before this view opened is not made again.
  const handled = useRef(request?.count ?? 0);
  useEffect(() => {
    if (!request || request.count <= handled.current) return;
    handled.current = request.count;
    const variant = variants.find(({ id }) => id === request.variantId) ?? (variants.length === 1 ? variants[0] : undefined);
    if (variant && verdictOf(variant) === undefined && shown?.name !== "running" && shown?.name !== "confirm") explain(variant);
  }, [request?.count]);

  if (variants.length === 0 || !master) {
    return (
      <AiPart class="explanation" heading={t.heading} messages={messages}>
        <p class="detail-note">{!master ? t.noProfile : t.noVariants}</p>
      </AiPart>
    );
  }
  const running = shown?.name === "running";
  const asking = shown?.name === "confirm";
  // Said before any press, and the buttons are off: a press could only repeat it (a reload forgets a key that is not remembered).
  const unavailable = !plan.ready ? (plan.reason === "off" ? t.off : plan.reason === "not-set-up" ? t.notSetUp(providerName) : t.missingCapability(providerName)) : undefined;
  const shownVerdicts = variants.flatMap((variant) => {
    const verdict = verdictOf(variant);
    if (verdict) return [{ variant, verdict, stale: false }];
    const old = staleVerdictOf(variant);
    return old ? [{ variant, verdict: old, stale: true }] : [];
  });
  // A variant with a valid verdict needs no button: pressing it again would pay for the same answer.
  const pending = variants.filter((variant) => verdictOf(variant) === undefined);
  return (
    <AiPart class="explanation" forceOpen={shown !== undefined} heading={t.heading} provider={plan.ready ? providerName : undefined} model={plan.ready ? setting.model : undefined} messages={messages}>
      <div class="explanation-actions">
        {pending.map((variant) => (
          <button
            type="button"
            key={variant.id}
            class="explain-fit"
            data-variant={variant.id}
            disabled={unavailable !== undefined || !ready || running || asking}
            title={unavailable ?? (noText ? t.noText : ready ? undefined : t.needsText)}
            onClick={() => explain(variant)}
          >
            {staleVerdictOf(variant) ? (variants.length > 1 ? t.buttonAgainFor(variant.label) : t.buttonAgain) : variants.length > 1 ? t.buttonFor(variant.label) : t.button}
          </button>
        ))}
      </div>
      {unavailable !== undefined && (
        <p class="notice" data-part="unavailable">
          {unavailable}
        </p>
      )}
      {noText && <p class="detail-note">{t.noText}</p>}
      {plan.ready && <p class="detail-note">{t.sends(providerName, model)}</p>}
      {plan.ready && <PrivacyLink messages={messages} />}
      {plan.ready && local && (
        <p class="notice" data-part="local-note">
          {t.cost.local(providerName, model)}
        </p>
      )}
      {!local && estimates && pending.map((variant) => {
        const estimate = estimates.get(variant.id);
        return estimate ? <CostEstimate key={variant.id} messages={messages} variant={variant} plan={estimate} many={variants.length > 1} /> : null;
      })}
      {store && <p class="detail-note">{t.keeps}</p>}
      {postingText !== undefined && explanationTextCut(postingText) && pending.length > 0 && <p class="detail-note">{t.textLong(MAX_EXPLANATION_POSTING_CHARS)}</p>}
      {added && (
        <p class="notice" role="status" data-part="skill-added">
          {added.listed ? t.skills.alreadyListed(added.skill) : t.skills.added(added.skill, added.version)}
        </p>
      )}
      {shown?.name === "running" && (
        <p class="detail-note" role="status">
          {t.running}
        </p>
      )}
      {shown?.name === "confirm" && <CostQuestion messages={messages} plan={shown.plan} onConfirm={confirm} onDecline={() => setShown(undefined)} />}
      {shown?.name === "blocked" && shown.message !== unavailable && (
        <p class="notice" role="status">
          {shown.message}
        </p>
      )}
      {shown?.name === "failed" && (
        <p class="problem" role="alert">
          {t.failed(shown.message)}
        </p>
      )}
      {shownVerdicts.map(({ variant, verdict, stale }) => (
        <VerdictPanel key={variant.id} posting={posting} variant={variant} verdict={verdict} openPositions={openPositions} rating={rating} research={research} weights={weights} patterns={patterns} postingText={postingText} master={master} stale={stale ? { skills: addedSkills } : undefined} onConfirmSkill={confirmSuggested} messages={messages} />
      ))}
    </AiPart>
  );
}
