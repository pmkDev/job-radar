import { assessPatterns, assessRisk, combinedTotal, growthSignal, PATTERN_PENALTY_CAP, researchRiskSignals, RISK_PENALTY_CAP, type DemotionPattern, type EmployerAssessment, type RiskAssessment, type RiskDisputeLine, type RiskSignalLine, type RiskWeightRow } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { OpenPositionsState } from "./use-open-positions.js";

/** The signals the app knows: the growth of the open positions, when their history is long enough, and what the employer research found, when it was made. */
function knownSignals(openPositions: OpenPositionsState | undefined, research: EmployerAssessment | undefined) {
  const growth = openPositions?.name === "ready" ? growthSignal(openPositions.trend) : undefined;
  return [...(growth ? [growth] : []), ...(research ? researchRiskSignals(research.signals, research.disputes) : [])];
}

/** One dispute with its kind, its points and its source. */
function DisputeLine({ dispute, messages, className }: { dispute: RiskDisputeLine; messages: Messages; className: string }) {
  const text = messages.explanation.risk;
  return (
    <li class={className} data-kind={dispute.kind}>
      {text.dispute(text.disputeKinds[dispute.kind])} ({dispute.penalty > 0 ? text.costs(dispute.penalty) : text.noPenalty}){" "}
      {dispute.source.kind === "research" && (
        <a href={dispute.source.url} target="_blank" rel="noopener noreferrer">
          {messages.research.source}
        </a>
      )}
    </li>
  );
}

function SignalLine({ line, messages }: { line: RiskSignalLine; messages: Messages }) {
  const text = messages.explanation.risk;
  const name = text.signalNames[line.id];
  if (line.state === "unknown") {
    return (
      <li class="risk-signal" data-signal={line.id} data-state="unknown">
        <span class="statement-label">{name}</span> {text.unknown}
      </li>
    );
  }
  const { source } = line;
  const penalty = line.penalty > 0 ? text.costs(line.penalty) : text.noPenalty;
  if (line.id === "legal" && line.disputes) {
    return (
      <li class="risk-signal" data-signal="legal" data-state="known">
        <span class="statement-label">{name}</span> ({penalty})
        <ul class="risk-disputes">
          {line.disputes.map((dispute) => (
            <DisputeLine key={dispute.kind} dispute={dispute} messages={messages} className="risk-dispute" />
          ))}
        </ul>
      </li>
    );
  }
  if (line.id === "legal" && line.finding === "none" && source.kind === "research") {
    return (
      <li class="risk-signal" data-signal="legal" data-state="known">
        <span class="statement-label">{name}</span> {text.noDispute} ({penalty}){" "}
        <a href={source.url} target="_blank" rel="noopener noreferrer">
          {messages.research.source}
        </a>
      </li>
    );
  }
  if (source.kind === "research") {
    return (
      <li class="risk-signal" data-signal={line.id} data-state="known">
        <span class="statement-label">{name}</span> {messages.research.findings[line.finding] ?? line.finding} ({penalty}){" "}
        <a href={source.url} target="_blank" rel="noopener noreferrer">
          {messages.research.source}
        </a>
      </li>
    );
  }
  // The finding of the app's own record of the open positions is the trend's direction.
  const finding =
    line.id === "growth" && (line.finding === "growing" || line.finding === "stable" || line.finding === "shrinking")
      ? messages.detail.openPositions.trend({ kind: line.finding, open: source.open, earlier: source.earlier, daysEarlier: source.daysEarlier })
      : line.finding;
  return (
    <li class="risk-signal" data-signal={line.id} data-state="known">
      <span class="statement-label">{name}</span> {finding} ({penalty})
    </li>
  );
}

function Figure({ name, label, value }: { name: "fit" | "penalty" | "pattern-penalty" | "total"; label: string; value: string }) {
  return (
    <div class="risk-figure" data-figure={name}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** The demotion patterns of the user and the posting's text, when it is loaded (undefined: not loaded). */
export interface PatternInput {
  list: readonly DemotionPattern[];
  text: string | undefined;
}

/**
 * The employer risk of one posting next to its fit: fit, risk penalty and total as three separate figures, the signals behind
 * the penalty with their source, how many are unknown, and an expandable description of the calculation. The signals are the
 * growth of the open positions and, once the employer was researched, its size, funding, layoffs, employer rating and legal disputes (each with its kind) with a link to each source;
 * the rest are unknown and cost nothing. The points come from the user's weight table (`weights`, the defaults without one). With `patterns`,
 * the demotion patterns that match the posting's text are listed apart with the matching text and their penalty, shown as a figure of its own,
 * and the total combines both penalties; where the text is not loaded, that is said and nothing changes. No AI call.
 */
export function RiskBreakdown({ fit, openPositions, research, weights, patterns, messages }: { fit: number; openPositions: OpenPositionsState | undefined; research?: EmployerAssessment | undefined; weights?: readonly RiskWeightRow[] | undefined; patterns?: PatternInput | undefined; messages: Messages }) {
  const text = messages.explanation.risk;
  const risk: RiskAssessment = assessRisk(fit, knownSignals(openPositions, research), weights);
  const sizeClass = text.sizeClasses[risk.sizeClass];
  const matched = patterns ? assessPatterns(patterns.text, patterns.list) : undefined;
  const total = matched ? combinedTotal(risk.fit, risk.penalty, matched.penalty) : risk.total;
  const legal = risk.signals.find((line) => line.id === "legal");
  const disputes = legal?.state === "known" ? (legal.disputes ?? []) : [];
  return (
    <section class="risk" aria-label={text.heading}>
      <h4>{text.heading}</h4>
      <dl class="risk-figures">
        <Figure name="fit" label={text.fit} value={String(risk.fit)} />
        <Figure name="penalty" label={text.penalty} value={text.percent(risk.penalty)} />
        {matched && matched.active > 0 && <Figure name="pattern-penalty" label={text.patternPenalty} value={text.percent(matched.penalty)} />}
        <Figure name="total" label={text.total} value={String(total)} />
      </dl>
      <p class="detail-note risk-size">{risk.sizeAssumed ? text.sizeAssumed(sizeClass) : text.sizeKnown(sizeClass)}</p>
      <h5>{text.signals}</h5>
      <ul class="risk-signals">
        {risk.signals.map((line) => (
          <SignalLine key={line.id} line={line} messages={messages} />
        ))}
      </ul>
      <p class="risk-unknown">{text.unknownCount(risk.unknown, risk.signals.length)}</p>
      {risk.capped && <p class="detail-note">{text.capped(RISK_PENALTY_CAP)}</p>}
      {matched && matched.active > 0 && (
        <section class="risk-patterns" aria-label={text.patterns.heading} data-part="patterns">
          <h5>{text.patterns.heading}</h5>
          {!matched.textLoaded ? (
            <p class="detail-note" data-part="patterns-text-not-loaded">
              {text.patterns.notLoaded}
            </p>
          ) : matched.matches.length === 0 ? (
            <p class="detail-note" data-part="patterns-none">
              {text.patterns.noMatch(matched.active)}
            </p>
          ) : (
            <ul class="risk-pattern-matches">
              {matched.matches.map((match) => (
                <li key={match.id} class="risk-pattern" data-pattern={match.id}>
                  <span class="statement-label">{text.patterns.matched(match.label, match.weight)}</span>
                  {match.excerpts.map((excerpt, index) => (
                    <span key={index}>
                      {" "}
                      <q>{excerpt}</q>
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          )}
          {matched.capped && <p class="detail-note">{text.patterns.capped(PATTERN_PENALTY_CAP)}</p>}
        </section>
      )}
      <details class="risk-calculation">
        <summary>{text.calculation}</summary>
        <p>{text.calculationText(RISK_PENALTY_CAP)}</p>
        {matched && matched.active > 0 && <p>{text.patternCalculation(PATTERN_PENALTY_CAP)}</p>}
        {disputes.length > 0 && (
          <>
            <p>{text.disputeCalculation(sizeClass)}</p>
            <ul class="risk-calculation-disputes">
              {disputes.map((dispute) => (
                <DisputeLine key={dispute.kind} dispute={dispute} messages={messages} className="risk-calculation-dispute" />
              ))}
            </ul>
          </>
        )}
      </details>
    </section>
  );
}
