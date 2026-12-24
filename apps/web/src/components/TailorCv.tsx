import {
  AI_PROVIDERS,
  checkCvEvidence,
  explanationFacts,
  generateCv,
  MAX_CV_POSTING_CHARS,
  planCvGeneration,
  planJudgeBand,
  linkCvVersion,
  saveCvVersion,
  storedExplanation,
  type AiProvider,
  type AiTaskSetting,
  type ApplicationStore,
  type BulkOperationPlan,
  type CheckedCv,
  type CvLineRef,
  type CvVersion,
  type CvVersionStore,
  type ExplanationStore,
  type ProfileMaster,
  type ProfileVariant,
  type StructuredCv,
  type AiCallContext,
} from "@job-radar/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AiKeyProvider } from "../ai-keys.js";
import type { AiTaskPlan } from "../ai-task-settings.js";
import { JudgeEstimate } from "./JudgeEstimate.js";
import { stageKey, stageOptions, type EvidenceStages } from "../evidence-stages.js";
import { mustHaveTermsOf } from "../ats-check.js";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import { CvEditor } from "./CvEditor.js";
import { AiPart } from "./AiPart.js";
import { PrivacyLink } from "./PrivacyLink.js";
import type { TextState } from "./use-full-text.js";
import { AI_CALLS } from "../ai-calls.js";

/** What "Tailor CV" needs from the app: the profile, the selected role variant and the CV generation task as the user set it up. */
export interface TailorCvActions {
  /** The role variant the CV is written for (the one selected in the sidebar); undefined while none is selected. */
  variant: ProfileVariant | undefined;
  /** The master profile the variant's fact ids refer to; undefined while no profile is saved. */
  master: ProfileMaster | undefined;
  /** The CV generation task's setting, and whether it can run now. */
  setting: AiTaskSetting;
  plan: AiTaskPlan;
  /** The provider adapter with the key of this visit; undefined when the key is not in memory. */
  providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined;
  /** Where CV versions are kept; undefined when the page has none, so that a CV is shown but not saved. */
  store?: CvVersionStore | undefined;
  /** Where applications are kept: a saved version is linked at once to the application of the posting, when there is one. */
  applications?: ApplicationStore | undefined;
  /**
   * Where the explanation of the posting is kept and how it was asked for (the explanation task's model and the profile version
   * are part of its key): the ATS check takes the must-have terms from it, without a provider call. `onExplain` starts "Explain
   * fit" for the selected variant. Without it the ATS check has no terms.
   */
  explanations?: { store: ExplanationStore; model: string; profileVersion: number; onExplain?: (() => void) | undefined } | undefined;
  /**
   * The embedding and judge stages of the evidence check, the same as "Explain fit" uses (see `EvidenceStages`): the CV and
   * its edits are checked with them when they can run, and a term outside the skill list stays unchecked without them.
   */
  stages?: EvidenceStages | undefined;
}

interface TailorCvProps {
  posting: Posting;
  /** The posting's full text; the CV is written from it. */
  text: TextState;
  messages: Messages;
  actions: TailorCvActions;
}

type Shown =
  | { name: "running" }
  | { name: "confirm"; plan: Extract<BulkOperationPlan, { status: "needs-confirmation" }> }
  | { name: "blocked"; message: string }
  | { name: "failed"; message: string };

/** The CV the panel holds. `savedAt` is set for a version that is in storage; `notSaved` carries the reason when a new CV could not be saved. */
interface Held {
  cv: StructuredCv;
  savedAt?: string | undefined;
  /** Found in storage: no request was made. */
  fromStorage: boolean;
  /** The id of the version when it is in storage. */
  versionId?: string | undefined;
  /** The lines (by section and line) the user confirmed although they are unsupported. */
  confirmedLines: CvLineRef[];
  notSaved?: string | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The most lines of a CV the judge estimate assumes to be borderline: an upper bound, not a forecast. */
const CV_LINE_BOUND = 40;

function estimateOf(setting: AiTaskSetting, options: Parameters<typeof planCvGeneration>[1]): BulkOperationPlan | undefined {
  try {
    return planCvGeneration(setting, options);
  } catch {
    return undefined;
  }
}

function CostEstimate({ messages, plan }: { messages: Messages; plan: BulkOperationPlan }) {
  const text = messages.tailorCv.cost;
  if (plan.status === "disabled") return null;
  const { estimate } = plan;
  const sentence =
    estimate.costUsd === undefined
      ? text.beforeUnknown(estimate.model)
      : plan.status === "needs-confirmation"
        ? text.beforeAbove(messages.usd(estimate.costUsd), messages.usd(plan.limitUsd))
        : text.beforeWithin(messages.usd(estimate.costUsd), messages.usd(plan.limitUsd));
  return (
    <p class="detail-note explanation-estimate" data-part="cv-estimate" data-status={plan.status}>
      {sentence}
    </p>
  );
}

function CostQuestion({ messages, plan, onConfirm, onDecline }: { messages: Messages; plan: Extract<BulkOperationPlan, { status: "needs-confirmation" }>; onConfirm: () => void; onDecline: () => void }) {
  const text = messages.tailorCv.cost;
  const { estimate } = plan;
  return (
    <section class="notice explanation-cost" role="alertdialog" aria-labelledby="tailor-cv-cost-title">
      <h3 id="tailor-cv-cost-title">{text.title}</h3>
      <p>{estimate.costUsd === undefined ? text.reasons["price-unknown"] : text.reasons["above-limit"]}</p>
      <ul>
        <li data-part="cv-estimate">{estimate.costUsd === undefined ? text.estimateUnknown : text.estimate(messages.usd(estimate.costUsd))}</li>
        <li data-part="cv-limit">{text.limit(messages.usd(plan.limitUsd))}</li>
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

interface CvViewProps {
  held: Held;
  checked: CheckedCv | undefined;
  variant: ProfileVariant;
  master: ProfileMaster;
  messages: Messages;
  /** Set when the CV can be edited: the press of "Edit CV". */
  onEdit?: (() => void) | undefined;
  /** The saved versions of this CV, newest first, and the one shown. */
  versions?: CvVersion[] | undefined;
  onShowVersion?: ((version: CvVersion) => void) | undefined;
}

/** The structured CV, read-only: the sections under the CV's own headings, each line with the profile facts it rests on and its evidence status. */
function CvView({ held, checked, variant, master, messages, onEdit, versions, onShowVersion }: CvViewProps) {
  const text = messages.tailorCv;
  const facts = useMemo(() => explanationFacts(master), [master]);
  const { cv } = held;
  const confirmed = new Set(held.confirmedLines.map(({ section, line }) => `${section}:${line}`));
  const attention = checked?.sections.reduce((sum, section, sectionIndex) => sum + section.lines.filter((line, lineIndex) => line.status === "unsupported" && !confirmed.has(`${sectionIndex}:${lineIndex}`)).length, 0) ?? 0;
  const lineCount = cv.sections.reduce((sum, section) => sum + section.lines.length, 0);
  return (
    <section class="explanation-result cv-result" aria-label={text.result(variant.label)} data-variant={variant.id}>
      <h3>{text.result(variant.label)}</h3>
      {held.fromStorage && held.savedAt !== undefined && <p class="detail-note" data-part="stored">{text.saved(held.savedAt.slice(0, 10))}</p>}
      {!held.fromStorage && held.savedAt !== undefined && <p class="detail-note" data-part="saved-new">{text.savedNew}</p>}
      {held.notSaved !== undefined && (
        <p class="notice" role="status" data-part="not-saved">
          {text.notSaved(held.notSaved)}
        </p>
      )}
      {onEdit && (
        <div class="explanation-actions">
          <button type="button" class="cv-edit-button" onClick={onEdit}>
            {text.edit.button}
          </button>
        </div>
      )}
      {versions && versions.length > 1 && (
        <ul class="cv-versions" aria-label={text.edit.versions} data-part="versions">
          {versions.map((version) => (
            <li key={version.id} data-version-id={version.id} data-shown={version.id === held.versionId ? "true" : undefined}>
              {text.edit.version(version.savedAt.slice(0, 10))}{" "}
              {version.id === held.versionId ? (
                <span>({text.edit.shown})</span>
              ) : (
                <button type="button" data-action="show-version" onClick={() => onShowVersion?.(version)}>
                  {text.edit.showVersion}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {confirmed.size > 0 && (
        <p class="detail-note" data-part="confirmed-note">
          {text.edit.confirmedNote(confirmed.size)}
        </p>
      )}
      {cv.contact.length > 0 && <p class="cv-contact">{cv.contact.map(({ value }) => value).join(" · ")}</p>}
      {checked &&
        (attention > 0 ? (
          <p class="notice" role="status" data-part="attention">
            {text.attention(attention)}
          </p>
        ) : (
          lineCount > 0 && (
            <p class="detail-note" data-part="attention">
              {text.allChecked}
            </p>
          )
        ))}
      {lineCount === 0 && <p class="detail-note">{text.emptyCv}</p>}
      {cv.sections.map((section, sectionIndex) =>
        section.lines.length === 0 ? null : (
          <section key={sectionIndex} class="explanation-part cv-section" data-kind={section.kind}>
            <h4>{cv.headings[section.kind]}</h4>
            <ul class="statements">
              {section.lines.map((line, lineIndex) => {
                const result = checked?.sections[sectionIndex]?.lines[lineIndex];
                const status = result?.status;
                const isConfirmed = status === "unsupported" && confirmed.has(`${sectionIndex}:${lineIndex}`);
                const reasons = result && result.status === "unsupported" ? result.problems.map((problem) => text.unsupportedReasons[problem]).join(" ") : undefined;
                return (
                  <li key={lineIndex} class="statement cv-line" data-status={status ?? "pending"} data-confirmed={isConfirmed ? "true" : undefined}>
                    <p class="cv-line-text">
                      {line.text}
                      {status !== undefined && (
                        <span class={`flag ${status}`} title={reasons ?? text.statusReasons[status]}>
                          {text.status[status]}
                        </span>
                      )}
                      {result?.note !== undefined && (
                        <span class="flag not-fully-checked" data-part="note" title={messages.explanation.notFullyCheckedReason}>
                          {messages.explanation.notFullyChecked}
                        </span>
                      )}
                      {isConfirmed && (
                        <span class="flag confirmed" data-part="confirmed">
                          {text.edit.confirmedFlag}
                        </span>
                      )}
                    </p>
                    <ul class="cv-facts" aria-label={text.facts}>
                      {line.factIds.map((id) => {
                        const fact = facts.get(id);
                        return (
                          <li key={id} data-fact-id={id}>
                            <span class="statement-label">{text.facts}</span> {fact ?? text.factMissing(id)}
                          </li>
                        );
                      })}
                    </ul>
                    {reasons !== undefined && <p class="statement-problems">{reasons}</p>}
                    {result && result.unsupportedTerms.length > 0 && <p class="statement-problems">{text.unsupportedTerms(result.unsupportedTerms.join(", "))}</p>}
                  </li>
                );
              })}
            </ul>
          </section>
        ),
      )}
      {checked && cv.sections.some((section) => section.lines.length > 0) && checked.sections.some((section) => section.lines.some((line) => line.status === "unchecked")) && (
        <p class="detail-note" data-part="unchecked-note">
          {text.uncheckedNote}
        </p>
      )}
    </section>
  );
}

/**
 * The "Tailor CV" part of a posting's detail page: one button that asks the CV generation task, for the selected role
 * variant, to write a CV for this one posting, and shows the structured CV read-only. Every line shows the profile facts
 * it is based on and the status the evidence check gives it (on this device, no provider call); unsupported lines are
 * marked. Nothing runs before the button is pressed. The estimate is shown first, and above the task's limit (or without
 * a price) a confirmation is asked, declining sends nothing. A finished CV is saved as a version and, when the page is
 * opened again, shown from storage without a call. A switched-off task or a missing profile shows its reason instead of the button.
 */
export function TailorCv({ posting, text, messages, actions }: TailorCvProps) {
  const t = messages.tailorCv;
  const { variant, master, setting, plan, providerFor, store, applications, explanations, stages } = actions;
  const [shown, setShown] = useState<Shown | undefined>();
  const [held, setHeld] = useState<Held | undefined>();
  const [checked, setChecked] = useState<CheckedCv | undefined>();
  const [readProblem, setReadProblem] = useState<string | undefined>();
  const [versions, setVersions] = useState<CvVersion[]>([]);
  const [editing, setEditing] = useState(false);
  // Only the latest request counts; a slower earlier one, or one that finishes after the page moved on, is dropped.
  const latest = useRef(0);
  useEffect(() => () => void (latest.current += 1), []);
  const providerName = messages.setup.dialog.aiTasks.providers[setting.provider];
  const postingId = posting.row.id;
  const postingText = text.name === "ready" ? text.text : undefined;
  const local = AI_PROVIDERS[setting.provider].local;

  // Opening the posting looks up the newest saved CV of this variant; it makes no request to a provider.
  useEffect(() => {
    if (!store || !variant) return;
    let current = true;
    store.forPosting(postingId).then(
      (versions: CvVersion[]) => {
        const mine = versions.filter((version) => version.variantId === variant.id);
        const newest = mine[0];
        if (current) setVersions(mine);
        if (current && newest) setHeld((now) => now ?? { cv: newest.cv, savedAt: newest.savedAt, fromStorage: true, versionId: newest.id, confirmedLines: newest.confirmedLines });
        setReadProblem(undefined);
      },
      (error: unknown) => current && setReadProblem(messageOf(error)),
    );
    return () => {
      current = false;
    };
  }, [store, postingId, variant?.id]);

  // The evidence check runs on this device, on the CV as held and the profile as saved now; it makes no provider call.
  useEffect(() => {
    if (!held || !master) {
      setChecked(undefined);
      return;
    }
    let current = true;
    checkCvEvidence(held.cv, master, stageOptions(stages)).then(
      (result) => current && setChecked(result),
      () => current && setChecked(undefined),
    );
    return () => {
      current = false;
    };
  }, [held, master, stageKey(stages)]);

  const posted = { title: posting.row.title, company: posting.row.company, text: postingText ?? "" };
  const estimate = useMemo(() => {
    if (!plan.ready || !master || !variant || postingText === undefined) return undefined;
    return estimateOf(setting, { variant, master, posting: { title: posting.row.title, company: posting.row.company, text: postingText } });
  }, [plan.ready, master, variant, postingText, setting, posting.row.title, posting.row.company]);

  // The judge stage's call for borderline lines, when it can be made: planned here, so that it is part of the estimate shown before generation.
  const judgePlan = useMemo(() => planJudgeBand(stages?.judge?.(), CV_LINE_BOUND), [stageKey(stages), CV_LINE_BOUND]);

  const run = (provider: AiProvider) => {
    if (!master || !variant || postingText === undefined) return;
    const mine = (latest.current += 1);
    setShown({ name: "running" });
    generateCv(provider, { model: setting.model, variant, master, posting: posted }).then(
      async (cv) => {
        let saved: Held;
        // The version is saved before it is shown, so that what is on screen is what reopening will show; a failed save is said.
        if (store) {
          try {
            const input = { postingId, variantId: variant.id, cv };
            const id = applications ? await saveCvVersion(applications, store, input) : await store.save(input);
            const version = await store.get(id);
            saved = { cv, savedAt: version?.savedAt ?? new Date().toISOString(), fromStorage: false, versionId: id, confirmedLines: [] };
            if (version) setVersions((now) => [version, ...now.filter((other) => other.id !== id)]);
          } catch (error) {
            saved = { cv, fromStorage: false, notSaved: messageOf(error), confirmedLines: [] };
          }
        } else {
          saved = { cv, fromStorage: false, confirmedLines: [] };
        }
        if (mine !== latest.current) return;
        setHeld(saved);
        setEditing(false);
        setShown(undefined);
      },
      (error: unknown) => mine === latest.current && setShown({ name: "failed", message: messageOf(error) }),
    );
  };

  // An edited CV is saved as a new version, linked like a generated one; the earlier versions stay. Without a store it is only shown. The editor stays open, so that the saved version can be exported.
  const saveEdit = async (cv: StructuredCv, confirmedLines: CvLineRef[]) => {
    if (!variant) return;
    const next: Held = { cv, fromStorage: false, confirmedLines };
    if (store) {
      const input = { postingId, variantId: variant.id, cv, confirmedLines };
      const id = applications ? await saveCvVersion(applications, store, input) : await store.save(input);
      const version = await store.get(id);
      next.savedAt = version?.savedAt ?? new Date().toISOString();
      next.versionId = id;
      if (version) setVersions((now) => [version, ...now.filter((other) => other.id !== id)]);
    }
    latest.current += 1;
    setHeld(next);
  };

  // Exporting a saved version is the user's choice of the CV that is sent: the application for the posting then links that version (replacing an earlier link). Without an application there is nothing to link.
  const linkExported = async () => {
    const versionId = held?.versionId;
    if (!store || !applications || versionId === undefined) return;
    await linkCvVersion(applications, store, postingId, versionId);
  };

  // The must-have terms for the ATS check: read from the stored explanation of this posting and variant at the moment of the check.
  const ats = useMemo(
    () =>
      variant && explanations
        ? {
            mustHaveTerms: async () => mustHaveTermsOf(postingText === undefined ? undefined : await storedExplanation({ store: explanations.store, postingId, profileVersion: explanations.profileVersion }, { model: explanations.model, variant, posting: { title: posting.row.title, company: posting.row.company, text: postingText } })),
            onExplain: explanations.onExplain,
          }
        : undefined,
    [variant, explanations?.store, explanations?.model, explanations?.profileVersion, explanations?.onExplain, postingId, postingText, posting.row.title, posting.row.company],
  );

  const press = () => {
    if (!master || !variant || postingText === undefined) return;
    const provider = plan.ready ? providerFor(plan.provider, AI_CALLS.cvGeneration) : undefined;
    if (!plan.ready || !provider) {
      latest.current += 1;
      setShown({ name: "blocked", message: !plan.ready ? (plan.reason === "off" ? t.off : plan.reason === "not-set-up" ? t.notSetUp(providerName) : t.missingCapability(providerName)) : t.noKey(providerName) });
      return;
    }
    // The cost guard: the one call is estimated like a bulk one, and above the limit of the task (or without a price) the user is asked first.
    let costPlan: BulkOperationPlan;
    try {
      costPlan = planCvGeneration(setting, { variant, master, posting: { title: posting.row.title, company: posting.row.company, text: postingText } });
    } catch (error) {
      latest.current += 1;
      setShown({ name: "failed", message: messageOf(error) });
      return;
    }
    if (costPlan.status === "needs-confirmation") {
      latest.current += 1;
      setShown({ name: "confirm", plan: costPlan });
      return;
    }
    run(provider);
  };

  const confirm = () => {
    if (shown?.name !== "confirm") return;
    const provider = plan.ready ? providerFor(plan.provider, AI_CALLS.cvGeneration) : undefined;
    if (!provider) {
      setShown({ name: "blocked", message: t.noKey(providerName) });
      return;
    }
    run(provider);
  };

  if (!master) {
    return (
      <AiPart class="explanation tailor-cv" heading={t.heading} messages={messages}>
        <p class="detail-note" data-part="unavailable">
          {t.noProfile}
        </p>
      </AiPart>
    );
  }
  const noText = text.name === "unavailable";
  const reason = !plan.ready ? (plan.reason === "off" ? t.off : plan.reason === "not-set-up" ? t.notSetUp(providerName) : t.missingCapability(providerName)) : !variant ? t.noVariant : undefined;
  const busy = shown?.name === "running" || shown?.name === "confirm";
  return (
    <AiPart class="explanation tailor-cv" forceOpen={shown !== undefined} heading={t.heading} provider={reason === undefined ? providerName : undefined} model={reason === undefined ? setting.model : undefined} messages={messages}>
      {variant && (
        <div class="explanation-actions">
          <button type="button" class="tailor-cv-button" data-variant={variant.id} disabled={reason !== undefined || text.name !== "ready" || busy} title={reason ?? (noText ? t.noText : text.name === "ready" ? undefined : t.needsText)} onClick={press}>
            {held ? t.buttonAgain : t.button}
          </button>
        </div>
      )}
      {reason !== undefined && (
        <p class="detail-note" data-part="unavailable">
          {reason}
        </p>
      )}
      {noText && <p class="detail-note">{t.noText}</p>}
      {reason === undefined && variant && plan.ready && (
        <>
          <p class="detail-note">{t.sends(providerName, setting.model, variant.label)}</p>
          <PrivacyLink messages={messages} />
        </>
      )}
      {reason === undefined && plan.ready && local && (
        <p class="notice" data-part="local-note">
          {t.cost.local(providerName, setting.model)}
        </p>
      )}
      {reason === undefined && !local && estimate && <CostEstimate messages={messages} plan={estimate} />}
      {reason === undefined && judgePlan && <JudgeEstimate plan={judgePlan} text={t.cost} messages={messages} />}
      {store && reason === undefined && <p class="detail-note">{t.keeps}</p>}
      {postingText !== undefined && postingText.length > MAX_CV_POSTING_CHARS && <p class="detail-note">{t.textLong(MAX_CV_POSTING_CHARS)}</p>}
      {readProblem !== undefined && (
        <p class="problem" role="alert">
          {t.readFailed(readProblem)}
        </p>
      )}
      {shown?.name === "running" && (
        <p class="detail-note" role="status">
          {t.running}
        </p>
      )}
      {shown?.name === "confirm" && <CostQuestion messages={messages} plan={shown.plan} onConfirm={confirm} onDecline={() => setShown(undefined)} />}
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
      {held && variant && editing && <CvEditor cv={held.cv} confirmedLines={held.confirmedLines} master={master} stages={stages} messages={messages} onSave={saveEdit} onCancel={() => setEditing(false)} ats={ats} stored={held.versionId !== undefined} onExported={linkExported} />}
      {held && variant && !editing && (
        <CvView
          held={held}
          checked={checked}
          variant={variant}
          master={master}
          messages={messages}
          onEdit={() => setEditing(true)}
          versions={versions}
          onShowVersion={(version) => setHeld({ cv: version.cv, savedAt: version.savedAt, fromStorage: true, versionId: version.id, confirmedLines: version.confirmedLines })}
        />
      )}
    </AiPart>
  );
}
