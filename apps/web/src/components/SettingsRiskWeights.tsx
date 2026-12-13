import { JobRadarError, RISK_PENALTY_CAP, RISK_PENALTY_KEYS, SIZE_CLASSES, type RiskPenaltyKey, type RiskWeightRow, type SizeClass } from "@job-radar/core";
import { useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { DEFAULT_RISK_WEIGHTS, isDefaultRiskWeights, weightOf, withWeight, type StoredRiskWeights, type WeightProblem } from "../risk-weights-store.js";

interface SettingsRiskWeightsProps {
  messages: Messages;
  /** The table in force and, when the stored one could not be read, why. */
  weights: StoredRiskWeights;
  /** Keeps a table and makes it the one in force; throws when it cannot be stored. */
  onChange: (table: readonly RiskWeightRow[]) => void;
}

const weightIn = (table: readonly RiskWeightRow[], size: SizeClass, key: RiskPenaltyKey): number => table.find((row) => row.size === size)?.weights[key] ?? 0;

const messageOf = (error: unknown): string => (error instanceof JobRadarError || error instanceof Error ? error.message : String(error));

/**
 * The weight table of the employer risk by size class and finding (the dispute kinds included), with the defaults beside
 * the values. A weight is checked when it is committed and stored at once; a value that is not a whole number of points
 * from 0 to the cap is refused with its reason and the field shows the stored weight again. "Reset to defaults" restores
 * the table. The table applies to the explanation of every posting at once; nothing is requested.
 */
export function SettingsRiskWeights({ messages, weights, onChange }: SettingsRiskWeightsProps) {
  const text = messages.setup.dialog.riskWeights;
  const risk = messages.explanation.risk;
  const [problem, setProblem] = useState<{ cell: string; problem: WeightProblem } | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>();
  const { table } = weights;

  const persist = (next: readonly RiskWeightRow[], done: string, failed: (message: string) => string): boolean => {
    try {
      onChange(next);
    } catch (error) {
      setStatus(undefined);
      setFailure(failed(messageOf(error)));
      return false;
    }
    setFailure(undefined);
    setStatus(done);
    return true;
  };

  const commit = (event: Event, size: SizeClass, key: RiskPenaltyKey) => {
    const input = event.currentTarget as HTMLInputElement;
    const cell = `${size}.${key}`;
    const checked = weightOf(input.value);
    if ("problem" in checked) {
      // The rejected text must not look like the stored weight.
      input.value = String(weightIn(table, size, key));
      setStatus(undefined);
      setFailure(undefined);
      return setProblem({ cell, problem: checked.problem });
    }
    setProblem(undefined);
    if (checked.weight === weightIn(table, size, key)) return;
    if (!persist(withWeight(table, size, key, checked.weight), text.saved, text.saveFailed)) input.value = String(weightIn(table, size, key));
  };

  const problemText = ({ problem: reason }: { problem: WeightProblem }): string => {
    const message = text.problems[reason];
    return typeof message === "function" ? message(RISK_PENALTY_CAP) : message;
  };

  return (
    <div class="risk-weights" data-risk-weights>
      <p class="setting-hint">{text.intro}</p>
      <p class="setting-hint risk-weights-cap">{text.cap(RISK_PENALTY_CAP)}</p>
      {weights.problem !== undefined && (
        <p class="problem" role="alert" data-risk-weights-state="unreadable">
          {text.unreadable(weights.problem)}
        </p>
      )}
      {problem !== undefined && (
        <p class="problem" role="alert" data-problem={problem.problem} data-problem-cell={problem.cell}>
          {problemText(problem)}
        </p>
      )}
      {failure !== undefined && (
        <p class="problem" role="alert">
          {failure}
        </p>
      )}
      <table class="risk-weights-table" aria-label={text.tableLabel}>
        <thead>
          <tr>
            <th scope="col">{text.finding}</th>
            {SIZE_CLASSES.map((size) => (
              <th scope="col" key={size} data-size={size}>
                {risk.sizeClasses[size]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {RISK_PENALTY_KEYS.map((key) => (
            <tr key={key} data-finding={key}>
              <th scope="row">{text.findings[key]}</th>
              {SIZE_CLASSES.map((size) => {
                const standard = weightIn(DEFAULT_RISK_WEIGHTS, size, key);
                return (
                  <td key={size}>
                    <input
                      type="text"
                      inputMode="numeric"
                      autocomplete="off"
                      class="risk-weight-input"
                      aria-label={text.cellLabel(text.findings[key], risk.sizeClasses[size])}
                      data-cell={`${size}.${key}`}
                      // Remounts when the stored weight changes (a reset), so that the field never shows an older value.
                      key={`${size}.${key}.${weightIn(table, size, key)}`}
                      value={String(weightIn(table, size, key))}
                      onChange={(event) => commit(event, size, key)}
                    />
                    <span class="setting-hint risk-weight-default">{text.defaultValue(standard)}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div class="risk-weights-actions">
        <button type="button" data-action="reset-risk-weights" disabled={isDefaultRiskWeights(table) && weights.problem === undefined} onClick={() => {
          setProblem(undefined);
          persist(DEFAULT_RISK_WEIGHTS, text.resetDone, text.resetFailed);
        }}>
          {text.reset}
        </button>
        <span role="status" class="setting-hint">
          {status ?? (isDefaultRiskWeights(table) && weights.problem === undefined ? text.isDefault : "")}
        </span>
      </div>
    </div>
  );
}
