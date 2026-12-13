import { EMPLOYMENT_TYPES, JobRadarError, MAX_PROFILE_VARIANTS, changeVariant, planVariantSuggestions, REGIONS, ROLE_PRESETS, SALARY_PERIODS, SENIORITY_LEVELS, suggestionFactIds, suggestVariants, type Profile, type ProfileStore, type ProfileVariant } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { cvExtractionPlan, FACT_LISTS } from "../profile-import.js";
import { estimatesFor, type ProfileSession } from "../profile-session.js";
import { emptyVariantForm, formOfSuggestion, formOfVariant, profileWithoutVariant, referencableFacts, variantFromForm, type VariantForm, type VariantProblem } from "../variant-form.js";
import { PrivacyLink } from "./PrivacyLink.js";
import type { useSetup } from "./use-setup.js";
import { AI_CALLS } from "../ai-calls.js";

interface SettingsVariantsProps {
  messages: Messages;
  store: ProfileStore;
  tasks: ReturnType<typeof useSetup>["aiTasks"];
  /** False while the section is hidden but kept mounted; the profile is read again when it becomes visible, and an open form stays. */
  active?: boolean;
  /** Where the estimates of the last CV import are kept; the suggestions use them for the same profile. */
  session?: ProfileSession | undefined;
}

type Stored = { state: "loading" } | { state: "none" } | { state: "profile"; profile: Profile } | { state: "unreadable"; message: string };
type Failure = { kind: "invalid" | "failed"; message: string };
/** The suggestions: not asked, waiting for the user to confirm what is sent, waiting for the model, or the answer. */
type Suggesting =
  | { stage: "idle" }
  | { stage: "confirm" }
  | { stage: "running" }
  | { stage: "shown"; variants: ProfileVariant[]; dropped: number; removedReferences: number; failure?: string };

const WORK_MODELS = ["remote", "hybrid", "on-site"] as const;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `list` with `value` in it or out of it, keeping the order of `all` for values it knows. */
function toggled<T extends string>(list: readonly T[], value: T, on: boolean): T[] {
  return on ? (list.includes(value) ? [...list] : [...list, value]) : list.filter((entry) => entry !== value);
}

/**
 * The role variants of the saved profile: two or three search directions that each hold goals only (target role, role
 * presets, skill weights, an optional seniority wish and hard conditions). A variant can refer to facts but the page
 * has no field that changes one; every change is applied to the stored profile through the profile functions, checked
 * like a profile file, and raises the profile version.
 */
export function SettingsVariants({ messages, store, tasks, active = true, session }: SettingsVariantsProps) {
  const text = messages.setup.dialog.variants;
  const profileText = messages.setup.dialog.profile;
  const [stored, setStored] = useState<Stored>({ state: "loading" });
  const [form, setForm] = useState<VariantForm | undefined>();
  const [problems, setProblems] = useState<VariantProblem[]>([]);
  const [failure, setFailure] = useState<Failure | undefined>();
  const [confirmRemove, setConfirmRemove] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState<Suggesting>({ stage: "idle" });
  // The suggestion the open form was made from; it is removed from the list once the form saves a variant.
  const [editedSuggestion, setEditedSuggestion] = useState<string | undefined>();
  // Counts the suggestion requests; an answer of any but the latest one is stale (cancelled or replaced) and ignored.
  const request = useRef(0);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  useEffect(() => {
    if (!active) return;
    store.load().then(
      (profile) => alive.current && setStored(profile ? { state: "profile", profile } : { state: "none" }),
      (error: unknown) => alive.current && setStored({ state: "unreadable", message: messageOf(error) }),
    );
  }, [store, active]);

  if (stored.state === "loading") return null;
  if (stored.state === "none") return <p class="setting-hint" data-variants="no-profile">{text.noProfile}</p>;
  if (stored.state === "unreadable") {
    return (
      <p class="problem" role="alert">
        {text.storedUnreadable(stored.message)}
      </p>
    );
  }
  const { profile } = stored;
  const atLimit = profile.variants.length >= MAX_PROFILE_VARIANTS;

  const change = (update: (current: VariantForm) => VariantForm) => {
    setProblems([]);
    setFailure(undefined);
    setForm((current) => (current ? update(current) : current));
  };

  /** Loads the stored profile again, applies `edit` to it, and saves; the page then shows what was stored. */
  const apply = async (edit: (current: Profile) => Profile, done: (saved: Profile) => string, onSaved?: () => void) => {
    setBusy(true);
    setFailure(undefined);
    let current: Profile | undefined;
    try {
      current = await store.load();
      if (!current) throw new JobRadarError("INVALID_PROFILE", "The profile is gone.");
      const saved = await store.save(edit(current));
      if (!alive.current) return;
      setStored({ state: "profile", profile: saved });
      setStatus(done(saved));
      setForm(undefined);
      setEditedSuggestion(undefined);
      onSaved?.();
      setConfirmRemove(undefined);
    } catch (error) {
      if (alive.current) setFailure({ kind: error instanceof JobRadarError && error.code === "INVALID_PROFILE" ? "invalid" : "failed", message: messageOf(error) });
    }
    if (alive.current) setBusy(false);
  };

  const withoutSuggestion = (id: string | undefined) =>
    setSuggesting((current) => (current.stage === "shown" ? { ...current, variants: current.variants.filter((entry) => entry.id !== id) } : current));

  const save = () => {
    if (!form) return;
    const taken = new Set(profile.variants.map(({ id }) => id));
    const built = variantFromForm(form, taken);
    if ("problems" in built) return setProblems(built.problems);
    setProblems([]);
    const editedId = form.id;
    const fromSuggestion = editedSuggestion;
    void apply(
      (current) => {
        // A variant deleted in another tab since the form was opened is not added back by an edit.
        if (editedId !== undefined && !current.variants.some(({ id }) => id === editedId)) throw new JobRadarError("INVALID_PROFILE", text.gone);
        return changeVariant(current, built.variant);
      },
      (saved) => text.saved(saved.profileVersion),
      () => withoutSuggestion(fromSuggestion),
    );
  };

  const remove = (id: string) => void apply((current) => profileWithoutVariant(current, id), (saved) => text.removed(saved.profileVersion));

  const open = (next: VariantForm, suggestionId?: string) => {
    setEditedSuggestion(suggestionId);
    setStatus(undefined);
    setProblems([]);
    setFailure(undefined);
    setConfirmRemove(undefined);
    setForm(next);
  };

  const problemOf = (field: VariantProblem["field"]) => problems.filter((problem) => problem.field === field);
  const problemText = (problem: VariantProblem): string => {
    const message = (text.problems[problem.field] as Record<string, string | ((detail: string) => string)>)[problem.code];
    return typeof message === "function" ? message(problem.detail ?? "") : (message ?? problem.code);
  };
  const problemLines = (field: VariantProblem["field"]) =>
    problemOf(field).map((problem) => (
      <p class="problem" role="alert" key={`${problem.code}-${problem.detail ?? ""}`} data-problem={problem.code}>
        {problemText(problem)}
      </p>
    ));

  const plan = cvExtractionPlan(tasks.settings, tasks.configured);
  const suggestText = text.suggest;
  const providerName = messages.setup.dialog.aiTasks.providers[tasks.settings["cv-extraction"].provider];
  const hasFacts = suggestionFactIds(profile.master).size > 0;
  // What the CV import estimated for this profile goes along with the facts, as a hint for the level only.
  const estimates = estimatesFor(session, profile.profileId);
  // The one call is checked against the cost limit of the task: above it, or with no known price, the user is told and the press says so.
  const costPlan = (() => {
    if (!plan.ready || suggesting.stage !== "confirm") return undefined;
    try {
      return planVariantSuggestions(tasks.settings["cv-extraction"], { master: profile.master, existing: profile.variants, ...(estimates ? { estimates } : {}), uiLanguage: messages.locale });
    } catch {
      return undefined;
    }
  })();
  const askCost = costPlan?.status === "needs-confirmation" ? costPlan : undefined;

  const suggest = async () => {
    const provider = plan.ready ? tasks.providerFor(plan.provider, AI_CALLS.variantSuggestions) : undefined;
    if (!plan.ready || !provider) return setSuggesting({ stage: "idle" }); // The button was off; only a key removed in between gets here.
    request.current += 1;
    const mine = request.current;
    setSuggesting({ stage: "running" });
    try {
      const result = await suggestVariants(provider, { model: plan.model, master: profile.master, existing: profile.variants, ...(estimates ? { estimates } : {}), uiLanguage: messages.locale });
      if (alive.current && request.current === mine) setSuggesting({ stage: "shown", variants: result.variants, dropped: result.dropped, removedReferences: result.removedReferences });
    } catch (error) {
      if (alive.current && request.current === mine) setSuggesting({ stage: "shown", variants: [], dropped: 0, removedReferences: 0, failure: messageOf(error) });
    }
  };

  /** Gives up on the running request: its answer is ignored when it arrives. */
  const cancel = () => {
    request.current += 1;
    setSuggesting({ stage: "idle" });
  };

  /** Stores a suggestion as it is, with an id that is free in the profile as it is now. */
  const accept = (suggestion: ProfileVariant) =>
    void apply(
      (current) => {
        const built = variantFromForm(formOfSuggestion(suggestion), new Set(current.variants.map(({ id }) => id)));
        if ("problems" in built) throw new JobRadarError("INVALID_PROFILE", suggestText.unusable);
        return changeVariant(current, built.variant);
      },
      (saved) => text.saved(saved.profileVersion),
      () => withoutSuggestion(suggestion.id),
    );

  const regionNames = (ids: readonly string[]) => ids.map((id) => REGIONS.filter((region) => region.id === id).map((region) => messages.regionLabel(region))[0] ?? id).join(", ");

  const suggestions = () => {
    if (suggesting.stage === "confirm" && plan.ready) {
      return (
        <div class="notice" role="status" data-suggest="confirm">
          <p>{suggestText.notice(providerName, plan.model)}</p>
          {estimates && <p data-suggest="estimates">{suggestText.noticeEstimates}</p>}
          <PrivacyLink messages={messages} />
          {askCost && (
            <div class="notice" role="alert" data-suggest="cost">
              <p>{askCost.estimate.costUsd === undefined ? suggestText.cost.unknown(askCost.estimate.model) : suggestText.cost.above(messages.usd(askCost.estimate.costUsd), messages.usd(askCost.limitUsd))}</p>
              <p class="setting-hint">{suggestText.cost.hint}</p>
            </div>
          )}
          <div class="profile-actions">
            <button type="button" data-action="send-suggest" disabled={costPlan === undefined || costPlan.status === "disabled"} onClick={() => void suggest()}>
              {askCost ? messages.setup.dialog.profile.confirmSendCost(providerName) : suggestText.confirmSend(providerName)}
            </button>
            <button type="button" class="plain" onClick={() => setSuggesting({ stage: "idle" })}>
              {suggestText.back}
            </button>
          </div>
        </div>
      );
    }
    if (suggesting.stage === "running") {
      return (
        <p class="setting-hint" role="status" data-suggest="running">
          {suggestText.running(providerName)}{" "}
          <button type="button" class="plain" data-action="cancel-suggest" onClick={cancel}>
            {suggestText.cancel}
          </button>
        </p>
      );
    }
    if (suggesting.stage !== "shown") return null;
    const { variants, failure: failed, dropped, removedReferences } = suggesting;
    return (
      <div class="variant-suggestions" data-suggest="shown">
        {failed !== undefined && (
          <p class="problem" role="alert" data-suggest-failure>
            {suggestText.failed(failed)}
          </p>
        )}
        {failed === undefined && variants.length === 0 && <p class="setting-hint">{suggestText.none}</p>}
        {(dropped > 0 || removedReferences > 0) && <p class="setting-hint" data-suggest-note>{suggestText.droppedNote(dropped, removedReferences)}</p>}
        {variants.length > 0 && <h5>{suggestText.listHeading(variants.length)}</h5>}
        {variants.map((suggestion) => (
          <div class="profile-fact" data-suggestion={suggestion.id} key={suggestion.id}>
            <div class="profile-fact-head">
              <strong>{suggestion.label}</strong>
              <button type="button" class="plain" aria-label={suggestText.accept(suggestion.label)} disabled={busy || atLimit} onClick={() => accept(suggestion)}>
                {suggestText.acceptShort}
              </button>
              <button type="button" class="plain" aria-label={suggestText.edit(suggestion.label)} disabled={busy || atLimit} onClick={() => open(formOfSuggestion(suggestion), suggestion.id)}>
                {suggestText.editShort}
              </button>
              <button type="button" class="plain" aria-label={suggestText.discard(suggestion.label)} disabled={busy} onClick={() => withoutSuggestion(suggestion.id)}>
                {suggestText.discardShort}
              </button>
            </div>
            <p>{suggestion.targetRole}</p>
            {suggestion.skillWeights.length > 0 && <p class="setting-hint">{suggestText.skillsLine(suggestion.skillWeights.map(({ skill }) => skill).join(", "))}</p>}
            {suggestion.seniority && <p class="setting-hint">{text.seniorityLine(suggestion.seniority.map((level) => profileText.seniorityLevels[level]).join(", "))}</p>}
            {suggestion.conditions.regions && <p class="setting-hint">{suggestText.regionsLine(regionNames(suggestion.conditions.regions))}</p>}
            <p class="setting-hint">{suggestText.factsLine(suggestion.factIds.length)}</p>
          </div>
        ))}
        {atLimit && variants.length > 0 && <p class="setting-hint">{text.limitReached(MAX_PROFILE_VARIANTS)}</p>}
        <div class="profile-actions">
          <button type="button" class="plain" onClick={() => setSuggesting({ stage: "idle" })}>
            {suggestText.back}
          </button>
        </div>
      </div>
    );
  };

  const editor = (current: VariantForm) => {
    const facts = referencableFacts(profile.master);
    return (
      <div class="variant-form" data-variant-form>
        <h4>{current.id === undefined ? text.formNew : text.formEdit(profile.variants.find(({ id }) => id === current.id)?.label ?? current.label)}</h4>
        <label class="profile-field">
          <span>{text.label}</span>
          <input type="text" data-field="label" autocomplete="off" value={current.label} onInput={(event) => change((form) => ({ ...form, label: (event.currentTarget as HTMLInputElement).value }))} />
        </label>
        {problemLines("label")}
        <label class="profile-field">
          <span>{text.targetRole}</span>
          <input type="text" data-field="targetRole" autocomplete="off" value={current.targetRole} onInput={(event) => change((form) => ({ ...form, targetRole: (event.currentTarget as HTMLInputElement).value }))} />
        </label>
        {problemLines("targetRole")}

        <fieldset class="variant-group" data-group="rolePresets">
          <legend>{text.rolePresets}</legend>
          {ROLE_PRESETS.map((preset) => (
            <label class="ai-task-switch" key={preset.id}>
              <input type="checkbox" data-value={preset.id} checked={current.rolePresets.includes(preset.id)} onChange={(event) => change((form) => ({ ...form, rolePresets: toggled(form.rolePresets, preset.id, (event.currentTarget as HTMLInputElement).checked) }))} />
              <span>{messages.roleLabel(preset)}</span>
            </label>
          ))}
        </fieldset>

        <fieldset class="variant-group" data-group="skillWeights">
          <legend>{text.skillWeights}</legend>
          <p class="setting-hint">{text.skillWeightsHint}</p>
          {current.skillWeights.map((entry, index) => (
            <div class="variant-skill" data-skill-row key={index}>
              <label class="profile-field">
                <span>{text.skill}</span>
                <input
                  type="text"
                  data-field="skill"
                  autocomplete="off"
                  value={entry.skill}
                  onInput={(event) => change((form) => ({ ...form, skillWeights: form.skillWeights.map((row, at) => (at === index ? { ...row, skill: (event.currentTarget as HTMLInputElement).value } : row)) }))}
                />
              </label>
              <label class="profile-field">
                <span>{text.weight}</span>
                <select data-field="weight" value={String(entry.weight)} onChange={(event) => change((form) => ({ ...form, skillWeights: form.skillWeights.map((row, at) => (at === index ? { ...row, weight: Number((event.currentTarget as HTMLSelectElement).value) } : row)) }))}>
                  {[1, 2, 3, 4, 5].map((weight) => (
                    <option value={weight} key={weight}>
                      {weight}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" class="plain" aria-label={text.removeSkill(entry.skill)} onClick={() => change((form) => ({ ...form, skillWeights: form.skillWeights.filter((_row, at) => at !== index) }))}>
                ×
              </button>
            </div>
          ))}
          {problemLines("skillWeights")}
          <button type="button" class="plain" data-action="add-skill" onClick={() => change((form) => ({ ...form, skillWeights: [...form.skillWeights, { skill: "", weight: 3 }] }))}>
            {text.addSkill}
          </button>
        </fieldset>

        <fieldset class="variant-group" data-group="conditions">
          <legend>{text.conditions}</legend>
          <p class="setting-hint">{text.conditionsHint}</p>
          <div class="variant-checks" data-group="regions">
            <span>{text.regions}</span>
            {REGIONS.map((region) => (
              <label class="ai-task-switch" key={region.id}>
                <input type="checkbox" data-value={region.id} checked={current.regions.includes(region.id)} onChange={(event) => change((form) => ({ ...form, regions: toggled(form.regions, region.id, (event.currentTarget as HTMLInputElement).checked) }))} />
                <span>{messages.regionLabel(region)}</span>
              </label>
            ))}
          </div>
          <div class="variant-checks" data-group="workModels">
            <span>{text.workModels}</span>
            {WORK_MODELS.map((model) => (
              <label class="ai-task-switch" key={model}>
                <input type="checkbox" data-value={model} checked={current.workModels.includes(model)} onChange={(event) => change((form) => ({ ...form, workModels: toggled(form.workModels, model, (event.currentTarget as HTMLInputElement).checked) }))} />
                <span>{messages.workModels[model]}</span>
              </label>
            ))}
          </div>
          <div class="variant-salary">
            <label class="profile-field">
              <span>{text.salaryAmount}</span>
              <input type="text" inputmode="decimal" data-field="salaryAmount" autocomplete="off" value={current.salaryAmount} onInput={(event) => change((form) => ({ ...form, salaryAmount: (event.currentTarget as HTMLInputElement).value }))} />
            </label>
            <label class="profile-field">
              <span>{text.salaryCurrency}</span>
              <input type="text" data-field="salaryCurrency" autocomplete="off" value={current.salaryCurrency} onInput={(event) => change((form) => ({ ...form, salaryCurrency: (event.currentTarget as HTMLInputElement).value }))} />
            </label>
            <label class="profile-field">
              <span>{text.salaryPeriod}</span>
              <select data-field="salaryPeriod" value={current.salaryPeriod} onChange={(event) => change((form) => ({ ...form, salaryPeriod: SALARY_PERIODS.find((period) => period === (event.currentTarget as HTMLSelectElement).value) ?? form.salaryPeriod }))}>
                {SALARY_PERIODS.map((period) => (
                  <option value={period} key={period}>
                    {text.periods[period]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {problemLines("salaryAmount")}
          {problemLines("salaryCurrency")}
          <label class="ai-task-switch">
            <input type="checkbox" data-field="partTime" checked={current.partTime} onChange={(event) => change((form) => ({ ...form, partTime: (event.currentTarget as HTMLInputElement).checked }))} />
            <span>{text.partTime}</span>
          </label>
          <label class="profile-field">
            <span>{text.hoursPerWeek}</span>
            <input type="text" inputmode="decimal" data-field="hoursPerWeek" autocomplete="off" value={current.hoursPerWeek} onInput={(event) => change((form) => ({ ...form, hoursPerWeek: (event.currentTarget as HTMLInputElement).value }))} />
          </label>
          {problemLines("hoursPerWeek")}
          <div class="variant-checks" data-group="employmentTypes">
            <span>{text.employmentTypes}</span>
            {EMPLOYMENT_TYPES.map((type) => (
              <label class="ai-task-switch" key={type}>
                <input type="checkbox" data-value={type} checked={current.employmentTypes.includes(type)} onChange={(event) => change((form) => ({ ...form, employmentTypes: toggled(form.employmentTypes, type, (event.currentTarget as HTMLInputElement).checked) }))} />
                <span>{text.employmentTypeNames[type]}</span>
              </label>
            ))}
          </div>
          <label class="profile-field">
            <span>{text.languagesOfWork}</span>
            <input type="text" data-field="languagesOfWork" autocomplete="off" value={current.languagesOfWork} onInput={(event) => change((form) => ({ ...form, languagesOfWork: (event.currentTarget as HTMLInputElement).value }))} />
            <span class="setting-hint">{text.languagesOfWorkHint}</span>
          </label>
          {problemLines("languagesOfWork")}
        </fieldset>

        <fieldset class="variant-group" data-group="seniority">
          <legend>{text.seniority}</legend>
          <p class="setting-hint">{text.seniorityHint}</p>
          {SENIORITY_LEVELS.map((level) => (
            <label class="ai-task-switch" key={level}>
              <input type="checkbox" data-value={level} checked={current.seniority.includes(level)} onChange={(event) => change((form) => ({ ...form, seniority: SENIORITY_LEVELS.filter((entry) => (entry === level ? (event.currentTarget as HTMLInputElement).checked : form.seniority.includes(entry))) }))} />
              <span>{profileText.seniorityLevels[level]}</span>
            </label>
          ))}
        </fieldset>

        {facts.length > 0 && (
          <fieldset class="variant-group" data-group="facts">
            <legend>{text.facts}</legend>
            <p class="setting-hint">{text.factsHint}</p>
            {FACT_LISTS.map((list) => {
              const ofList = facts.filter((fact) => fact.list === list);
              return (
                ofList.length > 0 && (
                  <div class="variant-checks" key={list}>
                    <span>{profileText.lists[list]}</span>
                    {ofList.map((fact) => (
                      <label class="ai-task-switch" key={fact.id}>
                        <input type="checkbox" data-value={fact.id} checked={current.factIds.includes(fact.id)} onChange={(event) => change((form) => ({ ...form, factIds: toggled(form.factIds, fact.id, (event.currentTarget as HTMLInputElement).checked) }))} />
                        <span>{fact.label}</span>
                      </label>
                    ))}
                  </div>
                )
              );
            })}
          </fieldset>
        )}

        {problems.length > 0 && <p class="setting-hint">{text.problemsHeading}</p>}
        {failure && (
          <p class="problem" role="alert">
            {failure.kind === "invalid" ? text.invalid(failure.message) : text.saveFailed(failure.message)}
          </p>
        )}
        <div class="profile-actions">
          <button type="button" data-action="save-variant" disabled={busy} onClick={save}>
            {busy ? text.saving : text.save}
          </button>
          <button
            type="button"
            class="plain"
            disabled={busy}
            onClick={() => {
              setForm(undefined);
              setEditedSuggestion(undefined);
            }}
          >
            {text.cancel}
          </button>
        </div>
      </div>
    );
  };

  const variantCard = (variant: ProfileVariant) => (
    <div class="profile-fact" data-variant={variant.id} key={variant.id}>
      <div class="profile-fact-head">
        <strong>{variant.label}</strong>
        <button type="button" class="plain" aria-label={text.edit(variant.label)} disabled={busy} onClick={() => open(formOfVariant(variant))}>
          {text.editShort}
        </button>
        <button type="button" class="plain" aria-label={text.remove(variant.label)} disabled={busy} onClick={() => setConfirmRemove(variant.id)}>
          {text.removeShort}
        </button>
      </div>
      <p>{variant.targetRole}</p>
      {variant.seniority && <p class="setting-hint" data-seniority>{text.seniorityLine(variant.seniority.map((level) => profileText.seniorityLevels[level]).join(", "))}</p>}
      {confirmRemove === variant.id && (
        <div class="notice" role="alert" data-confirm="remove">
          <p>{text.removeConfirm(variant.label)}</p>
          <div class="profile-actions">
            <button type="button" disabled={busy} onClick={() => remove(variant.id)}>
              {text.removeYes}
            </button>
            <button type="button" class="plain" disabled={busy} onClick={() => setConfirmRemove(undefined)}>
              {text.removeKeep}
            </button>
          </div>
          {failure && (
            <p class="problem" role="alert">
              {failure.kind === "invalid" ? text.invalid(failure.message) : text.saveFailed(failure.message)}
            </p>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div class="profile-import variant-list" data-variants>
      <p class="setting-hint">{text.intro}</p>
      <p class="setting-hint" data-variant-count>
        {text.count(profile.variants.length, MAX_PROFILE_VARIANTS)}
      </p>
      {status && (
        <p class="notice" role="status" data-status>
          {status}
        </p>
      )}
      {profile.variants.length === 0 && <p class="setting-hint">{text.empty}</p>}
      {profile.variants.map(variantCard)}
      {form && editor(form)}
      {!form && (
        <div class="profile-actions">
          <button type="button" data-action="add-variant" disabled={atLimit || busy} onClick={() => open(emptyVariantForm())}>
            {text.add}
          </button>
        </div>
      )}
      {atLimit && !form && <p class="setting-hint" data-limit-reached>{text.limitReached(MAX_PROFILE_VARIANTS)}</p>}
      {!form && (
        <section class="variant-suggest" data-suggest-section>
          <h4>{suggestText.heading}</h4>
          <p class="setting-hint">{suggestText.hint}</p>
          {suggesting.stage === "idle" && (
            <>
              <div class="profile-actions">
                <button type="button" data-action="suggest" disabled={atLimit || busy || !hasFacts || !plan.ready || !tasks.canCall(plan.provider)} onClick={() => setSuggesting({ stage: "confirm" })}>
                  {suggestText.button}
                </button>
              </div>
              {!hasFacts && <p class="setting-hint">{suggestText.noFacts}</p>}
              {hasFacts && !plan.ready && (
                <p class="setting-hint" data-suggest-unavailable>
                  {plan.reason === "off" ? profileText.cannotRun.off : plan.reason === "not-set-up" ? profileText.cannotRun.notSetUp(providerName) : profileText.cannotRun.missingCapability}
                </p>
              )}
            </>
          )}
          {suggestions()}
        </section>
      )}
    </div>
  );
}
