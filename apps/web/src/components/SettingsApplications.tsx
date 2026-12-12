import { DEFAULT_NO_ANSWER_DAYS } from "@job-radar/core";
import { useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import type { RadarSettings } from "../radar-settings.js";
import { NumberField } from "./NumberField.js";
import { SettingRow } from "./SettingRow.js";

interface SettingsApplicationsProps {
  messages: Messages;
  /** The period now in force. */
  days: number;
  onChange: (change: (current: RadarSettings) => RadarSettings) => void;
}

/** The period after which silence shows as "no answer" or "overdue" in the application log: a positive whole number of days; empty means the default. */
export function SettingsApplications({ messages, days, onChange }: SettingsApplicationsProps) {
  const text = messages.setup.settings;
  const [problem, setProblem] = useState<string | undefined>();
  return (
    <>
      {problem !== undefined && (
        <p class="problem" role="alert">
          {problem}
        </p>
      )}
      <SettingRow title={text.noAnswerDays} hint={text.noAnswerDaysHint}>
        <NumberField
          label={text.noAnswerDays}
          value={days}
          placeholder={text.defaultValue(DEFAULT_NO_ANSWER_DAYS)}
          min={1}
          max={undefined}
          onCommit={(value) => {
            setProblem(undefined);
            onChange((current) => ({ ...current, noAnswerDays: value ?? DEFAULT_NO_ANSWER_DAYS }));
          }}
          onInvalid={() => setProblem(text.outOfRange(text.noAnswerDays, 1, undefined))}
        />
      </SettingRow>
    </>
  );
}
