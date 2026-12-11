import { AI_TASK_IDS, modelFamily, sameFamilyWarning, type AiPresetResult as PresetResult, type AiProviderId } from "@job-radar/core";
import { aiOffCause } from "../ai-task-settings.js";
import type { Messages } from "../i18n/en.js";

interface AiPresetResultProps {
  messages: Messages;
  result: PresetResult;
  /** The providers the preset could use: the ones the user has, without the browser model. */
  inUse: ReadonlySet<AiProviderId>;
}

/**
 * What a preset made of the task settings: every task with its provider and model, the tasks it switched off with
 * the reason in the user's language, and the warning about a judge of the explanation's model family.
 */
export function AiPresetResult({ messages, result, inUse }: AiPresetResultProps) {
  const text = messages.setup.dialog.aiTasks;
  const capabilityNames = messages.setup.dialog.ai.capabilityNames;
  const disabled = new Set(result.disabled.map(({ task }) => task));
  const reasonOf = (task: (typeof AI_TASK_IDS)[number]): string => {
    const setting = result.settings[task];
    const cause = aiOffCause(task, setting, inUse);
    const name = text.providers[setting.provider];
    if (cause.reason === "second-family") return text.secondFamily;
    if (cause.reason === "missing-capability") return text.lacks(name, capabilityNames[cause.capability]);
    return text.notChosen(name);
  };
  const { judge, explanation } = result.settings;
  const family = sameFamilyWarning(result.settings) === undefined ? undefined : text.familyWarning(judge.model, explanation.model, modelFamily(explanation.model));
  return (
    <div class="ai-preset-result">
      <ul class="ai-preset-tasks">
        {AI_TASK_IDS.filter((task) => !disabled.has(task)).map((task) => (
          <li key={task} data-task={task} data-enabled="true">
            {text.taskLine(text.tasks[task], text.providers[result.settings[task].provider], result.settings[task].model)}
          </li>
        ))}
      </ul>
      <h4>{text.switchedOff}</h4>
      {result.disabled.length === 0 ? (
        <p class="setting-hint">{text.nothingOff}</p>
      ) : (
        <ul class="ai-preset-off">
          {result.disabled.map(({ task }) => (
            <li key={task} data-task={task} data-enabled="false">
              {text.offLine(text.tasks[task], reasonOf(task))}
            </li>
          ))}
        </ul>
      )}
      {family && (
        <p class="notice ai-preset-warning">
          {family}
        </p>
      )}
    </div>
  );
}
