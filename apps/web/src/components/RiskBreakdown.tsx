import { assessRisk, growthSignal, RISK_PENALTY_CAP, type RiskAssessment, type RiskSignalLine } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import type { OpenPositionsState } from "./use-open-positions.js";

/** The signals the app knows without research: today the growth of the open positions, when their history is long enough. */
function knownSignals(openPositions: OpenPositionsState | undefined) {
  const signal = openPositions?.name === "ready" ? growthSignal(openPositions.trend) : undefined;
  return signal ? [signal] : [];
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
  // The only source today is the app's own record of the open positions, whose finding is the trend's direction.
  const finding =
    line.id === "growth" && (line.finding === "growing" || line.finding === "stable" || line.finding === "shrinking")
      ? messages.detail.openPositions.trend({ kind: line.finding, open: source.open, earlier: source.earlier, daysEarlier: source.daysEarlier })
      : line.finding;
  return (
    <li class="risk-signal" data-signal={line.id} data-state="known">
      <span class="statement-label">{name}</span> {finding} ({line.penalty > 0 ? text.costs(line.penalty) : text.noPenalty})
    </li>
  );
}

function Figure({ name, label, value }: { name: "fit" | "penalty" | "total"; label: string; value: string }) {
  return (
    <div class="risk-figure" data-figure={name}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/**
 * The employer risk of one posting next to its fit: fit, risk penalty and total as three separate figures, the signals behind
 * the penalty with their source, how many are unknown, and an expandable description of the calculation. The signals are the
 * ones the app knows without research (the growth of the open positions); the rest are unknown and cost nothing. No AI call.
 */
export function RiskBreakdown({ fit, openPositions, messages }: { fit: number; openPositions: OpenPositionsState | undefined; messages: Messages }) {
  const text = messages.explanation.risk;
  const risk: RiskAssessment = assessRisk(fit, knownSignals(openPositions));
  const sizeClass = text.sizeClasses[risk.sizeClass];
  return (
    <section class="risk" aria-label={text.heading}>
      <h4>{text.heading}</h4>
      <dl class="risk-figures">
        <Figure name="fit" label={text.fit} value={String(risk.fit)} />
        <Figure name="penalty" label={text.penalty} value={text.percent(risk.penalty)} />
        <Figure name="total" label={text.total} value={String(risk.total)} />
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
      <details class="risk-calculation">
        <summary>{text.calculation}</summary>
        <p>{text.calculationText(RISK_PENALTY_CAP)}</p>
      </details>
    </section>
  );
}
