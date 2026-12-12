import { explainFit, type AiProvider, type AiTaskSetting, type ExplainedStatement, type FitExplanation, type ProfileMaster, type ProfileVariant } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import type { AiKeyProvider } from "../ai-keys.js";
import type { AiTaskPlan } from "../ai-task-settings.js";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import { RiskBreakdown } from "./RiskBreakdown.js";
import type { TextState } from "./use-full-text.js";
import type { OpenPositionsState } from "./use-open-positions.js";

/** What the explanation needs from the app: the profile and the explanation task as the user set it up. */
export interface ExplainActions {
  variants: readonly ProfileVariant[];
  /** The master profile the variants' fact ids refer to; undefined while no profile is saved. */
  master: ProfileMaster | undefined;
  /** The explanation task's setting, and whether it can run now. */
  setting: AiTaskSetting;
  plan: AiTaskPlan;
  /** The provider adapter with the key of this visit; undefined when the key is not in memory. */
  providerFor: (provider: AiKeyProvider) => AiProvider | undefined;
}

interface ExplainFitProps {
  posting: Posting;
  /** The posting's full text; the explanation runs on it and its quotes are checked against it. */
  text: TextState;
  messages: Messages;
  actions: ExplainActions;
  /** The company's open-position history, which feeds the growth signal; none while it is not read or the app has no history. */
  openPositions?: OpenPositionsState | undefined;
}

type Shown =
  | { name: "running" }
  | { name: "blocked"; message: string }
  | { name: "failed"; message: string }
  | { name: "done"; variant: ProfileVariant; explanation: FitExplanation };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function Statement({ statement, messages }: { statement: ExplainedStatement; messages: Messages }) {
  const text = messages.explanation;
  return (
    <li class="statement" data-status={statement.status}>
      <p class="statement-requirement">
        {statement.requirement}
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

function StatementList({ title, statements, messages }: { title: string; statements: readonly ExplainedStatement[]; messages: Messages }) {
  return (
    <section class="explanation-part">
      <h4>{title}</h4>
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

function MissingList({ title, items, messages }: { title: string; items: readonly string[]; messages: Messages }) {
  return (
    <section class="explanation-part">
      <h4>{title}</h4>
      {items.length === 0 ? (
        <p class="detail-note">{messages.explanation.none}</p>
      ) : (
        <ul>
          {items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Verdict({ variant, explanation, openPositions, messages }: { variant: ProfileVariant; explanation: FitExplanation; openPositions: OpenPositionsState | undefined; messages: Messages }) {
  const text = messages.explanation;
  return (
    <section class="explanation-result" aria-label={text.result(variant.label)} data-variant={variant.id}>
      <h3>{text.result(variant.label)}</h3>
      <p class="explanation-score">{text.score(explanation.score)}</p>
      <RiskBreakdown fit={explanation.score} openPositions={openPositions} messages={messages} />
      <StatementList title={text.mustHavesMet} statements={explanation.mustHavesMet} messages={messages} />
      <MissingList title={text.mustHavesMissing} items={explanation.mustHavesMissing} messages={messages} />
      <StatementList title={text.niceToHavesMet} statements={explanation.niceToHavesMet} messages={messages} />
      <MissingList title={text.niceToHavesMissing} items={explanation.niceToHavesMissing} messages={messages} />
      <section class="explanation-part">
        <h4>{text.impression}</h4>
        <p>{explanation.impression}</p>
      </section>
      <p class="detail-note">{text.unchecked}</p>
    </section>
  );
}

/**
 * The "Explain fit" part of a posting's detail page: one button per role variant that asks the explanation task about
 * this one posting, and the verdict it returns. Nothing runs before a button is pressed, and an explanation is kept
 * only while the page shows the posting. A task that is switched off, or whose provider is not set up, answers the
 * press with the reason and sends nothing.
 */
export function ExplainFit({ posting, text, messages, actions, openPositions }: ExplainFitProps) {
  const t = messages.explanation;
  const { variants, master, setting, plan, providerFor } = actions;
  const [shown, setShown] = useState<Shown | undefined>();
  // Only the latest request counts; a slower earlier one, or one that finishes after the page moved on, is dropped.
  const latest = useRef(0);
  useEffect(() => () => void (latest.current += 1), []);
  const providerName = messages.setup.dialog.aiTasks.providers[setting.provider];
  const noText = text.name === "unavailable";
  const ready = text.name === "ready";

  const explain = (variant: ProfileVariant) => {
    if (!master || text.name !== "ready") return;
    const provider = plan.ready ? providerFor(plan.provider) : undefined;
    if (!plan.ready || !provider) {
      latest.current += 1;
      const reason = !plan.ready ? (plan.reason === "off" ? t.off : plan.reason === "not-set-up" ? t.notSetUp(providerName) : t.missingCapability(providerName)) : t.noKey(providerName);
      setShown({ name: "blocked", message: reason });
      return;
    }
    const mine = (latest.current += 1);
    setShown({ name: "running" });
    explainFit(provider, { model: plan.model, variant, master, posting: { title: posting.row.title, company: posting.row.company, text: text.text }, uiLanguage: messages.locale }).then(
      (explanation) => mine === latest.current && setShown({ name: "done", variant, explanation }),
      (error: unknown) => mine === latest.current && setShown({ name: "failed", message: messageOf(error) }),
    );
  };

  if (variants.length === 0 || !master) {
    return (
      <section class="explanation" aria-label={t.heading}>
        <h3>{t.heading}</h3>
        <p class="detail-note">{!master ? t.noProfile : t.noVariants}</p>
      </section>
    );
  }
  const running = shown?.name === "running";
  return (
    <section class="explanation" aria-label={t.heading}>
      <h3>{t.heading}</h3>
      <div class="explanation-actions">
        {variants.map((variant) => (
          <button
            type="button"
            key={variant.id}
            class="explain-fit"
            data-variant={variant.id}
            disabled={!ready || running}
            title={noText ? t.noText : ready ? undefined : t.needsText}
            onClick={() => explain(variant)}
          >
            {variants.length > 1 ? t.buttonFor(variant.label) : t.button}
          </button>
        ))}
      </div>
      {noText && <p class="detail-note">{t.noText}</p>}
      {plan.ready && <p class="detail-note">{t.sends(providerName, plan.model)}</p>}
      {shown?.name === "running" && (
        <p class="detail-note" role="status">
          {t.running}
        </p>
      )}
      {shown?.name === "blocked" && (
        <p class="notice" role="status">
          {shown.message}
        </p>
      )}
      {shown?.name === "failed" && (
        <p class="problem" role="alert">
          {t.failed(shown.message)}
        </p>
      )}
      {shown?.name === "done" && <Verdict variant={shown.variant} explanation={shown.explanation} openPositions={openPositions} messages={messages} />}
    </section>
  );
}
