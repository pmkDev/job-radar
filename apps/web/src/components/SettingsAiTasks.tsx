import { AI_PRESET_IDS, AI_PROVIDER_IDS, AI_TASK_IDS, modelFamily, sameFamilyWarning, suggestedAiModel, type AiPresetId, type AiPresetResult as PresetResult, type AiProviderId, type AiTaskId } from "@job-radar/core";
import { useState } from "preact/hooks";
import { aiChoiceProblem, aiModelProblem, type AiChoiceProblem } from "../ai-task-settings.js";
import type { Messages } from "../i18n/en.js";
import type { BrowserModel } from "../browser-embedder.js";
import { AiPresetResult } from "./AiPresetResult.js";
import { BrowserModelPanel } from "./BrowserModelPanel.js";
import { SettingRow } from "./SettingRow.js";
import type { useSetup } from "./use-setup.js";

interface SettingsAiTasksProps {
  messages: Messages;
  tasks: ReturnType<typeof useSetup>["aiTasks"];
  /** The model that runs in the browser; without it the page shows no download. */
  browserModel?: BrowserModel | undefined;
}

/**
 * The AI tasks: per task an on/off switch, the provider, the pinned model and the cost limit. A provider the user
 * has not set up, or one without a capability the task needs, cannot be chosen, and the choice says why.
 */
export function SettingsAiTasks({ messages, tasks, browserModel }: SettingsAiTasksProps) {
  const text = messages.setup.dialog.aiTasks;
  const capabilityNames = messages.setup.dialog.ai.capabilityNames;
  const [errors, setErrors] = useState<Partial<Record<AiTaskId, string>>>({});
  const [applied, setApplied] = useState<{ preset: AiPresetId; result: PresetResult; inUse: ReadonlySet<AiProviderId> } | undefined>();
  const inUse = new Set([...tasks.configured].filter((provider) => provider !== "browser"));
  const setError = (task: AiTaskId, message: string | undefined) =>
    setErrors((current) => {
      const { [task]: _previous, ...others } = current;
      return message === undefined ? others : { ...others, [task]: message };
    });

  const reasonOf = (problem: AiChoiceProblem, provider: AiProviderId): string => {
    const name = text.providers[provider];
    if (problem.reason === "missing-capability") return text.lacks(name, capabilityNames[problem.capability]);
    return provider === "ollama" ? text.notSetUpOllama : text.notSetUp(name);
  };

  const { judge, explanation } = tasks.settings;
  const familyWarning = sameFamilyWarning(tasks.settings) === undefined ? undefined : text.familyWarning(judge.model, explanation.model, modelFamily(explanation.model));

  return (
    <>
      <p class="setting-hint">{text.intro}</p>
      <div class="ai-presets-section">
        <h4>{text.presetsTitle}</h4>
        <p class="setting-hint">{text.presetsHint}</p>
        {inUse.size === 0 && <p class="setting-hint ai-presets-none">{text.noProvider}</p>}
        <div role="group" aria-label={text.presetsTitle} class="ai-presets">
          {AI_PRESET_IDS.map((preset) => (
            <button
              type="button"
              key={preset}
              disabled={inUse.size === 0}
              data-preset={preset}
              onClick={() => setApplied({ preset, result: tasks.applyPreset(preset), inUse })}
            >
              {text.presets[preset]}
            </button>
          ))}
        </div>
        {applied && applied.result.settings === tasks.settings && (
          <div class="ai-preset-applied" role="status" aria-live="polite">
            <p>{text.presetApplied(text.presets[applied.preset])}</p>
            <AiPresetResult messages={messages} result={applied.result} inUse={applied.inUse} />
          </div>
        )}
      </div>
      <p class="setting-hint">
        {text.modelHint} {text.limitHint}
      </p>
      <p class="notice ai-family-warning" role="status" aria-live="polite" hidden={familyWarning === undefined} data-warning="same-family">
        {familyWarning}
      </p>
      {AI_TASK_IDS.map((task) => {
        const setting = tasks.settings[task];
        const name = text.tasks[task];
        const current = aiChoiceProblem(task, setting.provider, tasks.configured);
        const error = errors[task];
        return (
          <div class="ai-task" data-task={task} data-enabled={setting.enabled ? "true" : "false"} key={task}>
            <SettingRow
              title={name}
              detail={
                current && (
                  <p class="setting-hint ai-task-problem" role="status">
                    {text.currentProblem(reasonOf(current, setting.provider))}
                  </p>
                )
              }
            >
              <label class="ai-task-switch">
                <input
                  type="checkbox"
                  aria-label={text.switchLabel(name)}
                  checked={setting.enabled}
                  // A task cannot be switched on while its provider cannot run it; it can always be switched off.
                  disabled={!setting.enabled && current !== undefined}
                  onChange={(event) => tasks.change(task, { enabled: (event.currentTarget as HTMLInputElement).checked })}
                />
                <span>{setting.enabled ? text.on : text.off}</span>
              </label>
            </SettingRow>
            <div class="ai-task-fields">
              <select
                aria-label={text.providerLabel(name)}
                value={setting.provider}
                onChange={(event) => {
                  const provider = (event.currentTarget as HTMLSelectElement).value as AiProviderId;
                  const model = suggestedAiModel(task, provider);
                  // A provider without a model for the task is not offered; if one slips through, the old provider's model is not kept under it.
                  if (model === undefined) return;
                  setError(task, undefined);
                  tasks.change(task, { provider, model });
                }}
              >
                {AI_PROVIDER_IDS.map((provider) => {
                  const problem = aiChoiceProblem(task, provider, tasks.configured);
                  const unavailable = problem !== undefined && provider !== setting.provider;
                  const label = text.providers[provider];
                  return (
                    <option value={provider} key={provider} disabled={unavailable} data-available={problem === undefined ? "true" : "false"}>
                      {unavailable ? text.unavailable(label, reasonOf(problem, provider)) : label}
                    </option>
                  );
                })}
              </select>
              <input
                type="text"
                aria-label={text.modelLabel(name)}
                autocomplete="off"
                spellcheck={false}
                // `key` makes a rejected text give way to the stored model again.
                key={`${setting.provider}:${setting.model}`}
                value={setting.model}
                onChange={(event) => {
                  const input = event.currentTarget as HTMLInputElement;
                  const model = input.value.trim();
                  const problem = aiModelProblem(setting.provider, model);
                  if (problem) {
                    input.value = setting.model;
                    return setError(task, text.invalidModel[problem]);
                  }
                  setError(task, undefined);
                  tasks.change(task, { model });
                }}
              />
              <input
                type="number"
                aria-label={text.limitLabel(name)}
                min={0}
                step="any"
                key={`limit:${setting.costLimitUsd}`}
                value={setting.costLimitUsd}
                onChange={(event) => {
                  const input = event.currentTarget as HTMLInputElement;
                  const limit = Number(input.value.trim());
                  if (input.value.trim() === "" || !Number.isFinite(limit) || limit < 0) {
                    input.value = String(setting.costLimitUsd);
                    return setError(task, text.invalidLimit);
                  }
                  setError(task, undefined);
                  tasks.change(task, { costLimitUsd: limit });
                }}
              />
            </div>
            {error && (
              <p class="setting-hint ai-task-error" role="alert">
                {error}
              </p>
            )}
            {task === "embedding" && setting.provider === "browser" && browserModel && <BrowserModelPanel messages={messages} model={browserModel} />}
          </div>
        );
      })}
    </>
  );
}
