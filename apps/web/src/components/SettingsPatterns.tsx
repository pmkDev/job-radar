import { DEMOTION_WEIGHT_MAX, JobRadarError, matchPatterns, MAX_MATCH_TEXT, patternProblem, type DemotionPattern } from "@job-radar/core";
import { useMemo, useState } from "preact/hooks";
import { emptyPatternForm, formOfPattern, patternFromForm, patternLines, type PatternForm, type PatternFormProblem } from "../demotion-pattern-form.js";
import { loadDemotionPatterns, saveDemotionPatterns } from "../demotion-pattern-store.js";
import type { Messages } from "../i18n/en.js";
import type { KeyValueStore } from "../view-settings.js";

interface SettingsPatternsProps {
  messages: Messages;
  /** Where the list is kept: the browser's storage; the same one the backup reads. */
  storage: KeyValueStore | undefined;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The text with the matched stretches in `<mark>`. */
function highlighted(text: string, ranges: readonly { start: number; end: number }[]) {
  const parts: (string | preact.JSX.Element)[] = [];
  let at = 0;
  for (const { start, end } of ranges) {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(<mark key={start}>{text.slice(start, end)}</mark>);
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

/**
 * The list of demotion patterns: requirement patterns the user keeps as data (label, patterns, weight, on or off). An
 * entry is added, edited, switched off and removed here; every change is checked and then stored at once. While a form is
 * open, a text box shows where its patterns match in pasted text.
 */
export function SettingsPatterns({ messages, storage }: SettingsPatternsProps) {
  const text = messages.setup.dialog.patterns;
  const loaded = useMemo(() => loadDemotionPatterns(storage), [storage]);
  const [list, setList] = useState<DemotionPattern[]>(loaded.list ?? []);
  const [form, setForm] = useState<PatternForm | undefined>();
  const [problems, setProblems] = useState<PatternFormProblem[]>([]);
  const [failure, setFailure] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>();
  const [confirmRemove, setConfirmRemove] = useState<string | undefined>();
  const [sample, setSample] = useState(text.test.sample);
  // The list is stored before it is shown, so a failed save leaves the page as the storage is.

  // An unreadable stored list is left untouched: no change is offered that would overwrite it.
  if (loaded.problem !== undefined) {
    return (
      <p class="problem" role="alert" data-patterns="unreadable">
        {text.unreadable(loaded.problem)}
      </p>
    );
  }

  const persist = (next: DemotionPattern[], done: string): boolean => {
    try {
      saveDemotionPatterns(storage, next);
    } catch (error) {
      setFailure(text.saveFailed(error instanceof JobRadarError ? error.message : messageOf(error)));
      return false;
    }
    setFailure(undefined);
    setList(next);
    setStatus(done);
    return true;
  };

  const change = (update: (current: PatternForm) => PatternForm) => {
    setProblems([]);
    setFailure(undefined);
    setForm((current) => (current ? update(current) : current));
  };

  const open = (next: PatternForm) => {
    setStatus(undefined);
    setProblems([]);
    setFailure(undefined);
    setConfirmRemove(undefined);
    setForm(next);
  };

  const save = () => {
    if (!form) return;
    const built = patternFromForm(form, new Set(list.map(({ id }) => id)));
    if ("problems" in built) return setProblems(built.problems);
    setProblems([]);
    const { entry } = built;
    const next = list.some(({ id }) => id === entry.id) ? list.map((current) => (current.id === entry.id ? entry : current)) : [...list, entry];
    if (persist(next, text.saved)) setForm(undefined);
  };

  const toggle = (id: string, enabled: boolean) => {
    setConfirmRemove(undefined);
    persist(list.map((entry) => (entry.id === id ? { ...entry, enabled } : entry)), text.saved);
  };

  const remove = (id: string) => {
    if (persist(list.filter((entry) => entry.id !== id), text.removed)) setConfirmRemove(undefined);
  };

  const problemText = ({ field, code, detail }: PatternFormProblem): string => {
    const message = (text.problems[field] as Record<string, string | ((detail: string) => string) | ((max: number) => string)>)[code];
    if (typeof message === "function") return field === "weight" ? (message as (max: number) => string)(DEMOTION_WEIGHT_MAX) : (message as (detail: string) => string)(detail ?? "");
    return message ?? code;
  };
  const problemLines = (field: PatternFormProblem["field"]) =>
    problems
      .filter((problem) => problem.field === field)
      .map((problem) => (
        <p class="problem" role="alert" key={`${problem.code}-${problem.detail ?? ""}`} data-problem={problem.code}>
          {problemText(problem)}
        </p>
      ));

  const editor = (current: PatternForm) => {
    // Lines that are not usable patterns match nothing; the form tells why when it is saved.
    const usable = patternLines(current.patterns).filter((line) => patternProblem(line) === undefined);
    const { ranges, skipped, truncated } = matchPatterns(sample, usable);
    return (
      <div class="variant-form" data-pattern-form>
        <h4>{current.id === undefined ? text.formNew : text.formEdit(list.find(({ id }) => id === current.id)?.label ?? current.label)}</h4>
        <label class="profile-field">
          <span>{text.label}</span>
          <input type="text" data-field="label" autocomplete="off" value={current.label} onInput={(event) => change((form) => ({ ...form, label: (event.currentTarget as HTMLInputElement).value }))} />
        </label>
        {problemLines("label")}
        <label class="profile-field">
          <span>{text.patterns}</span>
          <textarea data-field="patterns" rows={3} spellcheck={false} value={current.patterns} onInput={(event) => change((form) => ({ ...form, patterns: (event.currentTarget as HTMLTextAreaElement).value }))} />
          <span class="setting-hint">{text.patternsHint}</span>
        </label>
        {problemLines("patterns")}
        <label class="profile-field">
          <span>{text.weight}</span>
          <input type="number" data-field="weight" min={1} max={DEMOTION_WEIGHT_MAX} value={current.weight} onInput={(event) => change((form) => ({ ...form, weight: (event.currentTarget as HTMLInputElement).value }))} />
          <span class="setting-hint">{text.weightHint(DEMOTION_WEIGHT_MAX)}</span>
        </label>
        {problemLines("weight")}
        <label class="ai-task-switch">
          <input type="checkbox" data-field="enabled" checked={current.enabled} onChange={(event) => change((form) => ({ ...form, enabled: (event.currentTarget as HTMLInputElement).checked }))} />
          <span>{text.enabled}</span>
        </label>

        <div class="pattern-test" data-pattern-test>
          <h5>{text.test.title}</h5>
          <p class="setting-hint">{text.test.hint}</p>
          <label class="profile-field">
            <span>{text.test.textLabel}</span>
            <textarea data-field="sample" rows={5} value={sample} onInput={(event) => setSample((event.currentTarget as HTMLTextAreaElement).value)} />
          </label>
          <div class="profile-actions">
            <button type="button" class="plain" data-action="use-sample" onClick={() => setSample(text.test.sample)}>
              {text.test.useSample}
            </button>
          </div>
          <p class="setting-hint" role="status" data-test-result={ranges.length}>
            {usable.length === 0 ? text.test.noPatterns : ranges.length === 0 ? text.test.none : text.test.found(ranges.length)}
          </p>
          {skipped.length > 0 && (
            <p class="problem" role="alert" data-test-skipped={skipped.length}>
              {text.test.skipped(skipped)}
            </p>
          )}
          {truncated && (
            <p class="setting-hint" role="status" data-test-truncated>
              {text.test.truncated(MAX_MATCH_TEXT)}
            </p>
          )}
          <p class="pattern-test-text" data-test-text>
            {highlighted(sample, ranges)}
          </p>
        </div>

        {problems.length > 0 && <p class="setting-hint">{text.problemsHeading}</p>}
        {failure && (
          <p class="problem" role="alert">
            {failure}
          </p>
        )}
        <div class="profile-actions">
          <button type="button" data-action="save-pattern" onClick={save}>
            {text.save}
          </button>
          <button type="button" class="plain" onClick={() => setForm(undefined)}>
            {text.cancel}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div data-patterns="list">
      <p class="setting-hint">{text.intro}</p>
      {status && !form && (
        <p class="notice" role="status" data-patterns-status>
          {status}
        </p>
      )}
      {failure && !form && (
        <p class="problem" role="alert">
          {failure}
        </p>
      )}
      <p class="setting-hint">{text.count(list.length)}</p>
      {list.length === 0 && <p class="setting-hint">{text.empty}</p>}
      {list.map((entry) => (
        <div class="profile-fact" data-pattern={entry.id} key={entry.id}>
          <div class="profile-fact-head">
            <label class="ai-task-switch">
              <input type="checkbox" aria-label={text.switchLabel(entry.label)} checked={entry.enabled} onChange={(event) => toggle(entry.id, (event.currentTarget as HTMLInputElement).checked)} />
              <strong>{entry.label}</strong>
            </label>
            <button type="button" class="plain" aria-label={text.edit(entry.label)} onClick={() => open(formOfPattern(entry))}>
              {text.editShort}
            </button>
            <button type="button" class="plain" aria-label={text.remove(entry.label)} onClick={() => setConfirmRemove(entry.id)}>
              {text.removeShort}
            </button>
          </div>
          <p class="setting-hint">
            {text.weightLine(entry.weight)}
            {entry.enabled ? "" : ` (${text.off})`}
          </p>
          <p class="setting-hint">{text.patternsLine(entry.patterns.join(", "))}</p>
          {confirmRemove === entry.id && (
            <div class="notice" role="alert" data-confirm="remove">
              <p>{text.removeConfirm(entry.label)}</p>
              <div class="profile-actions">
                <button type="button" onClick={() => remove(entry.id)}>
                  {text.removeYes}
                </button>
                <button type="button" class="plain" onClick={() => setConfirmRemove(undefined)}>
                  {text.removeKeep}
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
      {form ? (
        editor(form)
      ) : (
        <div class="profile-actions">
          <button type="button" data-action="add-pattern" onClick={() => open(emptyPatternForm())}>
            {text.add}
          </button>
        </div>
      )}
    </div>
  );
}
