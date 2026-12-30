import {
  AI_PROVIDERS,
  answerApplicationQuestion,
  MAX_QUESTION_CHARS,
  planApplicationAnswer,
  planJudgeBand,
  type AiProvider,
  type AiTaskSetting,
  type AnswerSentence,
  type ApplicationAnswer,
  type ApplicationAnswerStore,
  type ApplicationStore,
  type BulkOperationPlan,
  type ProfileMaster,
  type ProfileVariant,
  type StoredApplicationAnswer,
  type AiCallContext,
} from "@job-radar/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AiKeyProvider } from "../ai-keys.js";
import type { AiTaskPlan } from "../ai-task-settings.js";
import { JudgeEstimate } from "./JudgeEstimate.js";
import { stageKey, stageOptions, type EvidenceStages } from "../evidence-stages.js";
import { recheckSentence } from "../application-answer-recheck.js";
import type { Messages } from "../i18n/en.js";
import type { Posting } from "../mark-views.js";
import { AiPart } from "./AiPart.js";
import { PrivacyLink } from "./PrivacyLink.js";
import type { TextState } from "./use-full-text.js";
import { AI_CALLS } from "../ai-calls.js";

/** What "Answer a question" needs from the app: the profile, the selected role variant, the CV generation task as the user set it up and the stores. */
export interface ApplicationAnswersActions {
  variant: ProfileVariant | undefined;
  master: ProfileMaster | undefined;
  /** The setting of the CV generation task, which also drafts answers. */
  setting: AiTaskSetting;
  plan: AiTaskPlan;
  providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined;
  /** Where answers are kept. */
  store: ApplicationAnswerStore;
  /** Where applications are kept: an answer is saved with the application of the posting, so without one nothing is saved. */
  applications: ApplicationStore;
  /** Makes the id of a new answer; a random one when left out. */
  newId?: (() => string) | undefined;
  now?: (() => number) | undefined;
  /** The embedding and judge stages of the evidence check, as "Explain fit" uses them; without them the check is the weaker one. */
  stages?: EvidenceStages | undefined;
}

interface Props {
  posting: Posting;
  text: TextState;
  messages: Messages;
  actions: ApplicationAnswersActions;
}

type Shown =
  | { name: "running" }
  | { name: "confirm"; plan: Extract<BulkOperationPlan, { status: "needs-confirmation" }> }
  | { name: "blocked"; message: string }
  | { name: "failed"; message: string };

/** One sentence of the answer being worked on. */
interface Item {
  key: number;
  sentence: AnswerSentence;
  /** Edited since the last check. */
  dirty: boolean;
  /** The user keeps this unsupported sentence as it is. */
  confirmed: boolean;
}

/** The answer on screen: the draft as the model made it, and what the user has made of it. */
interface Draft {
  question: string;
  original: ApplicationAnswer;
  items: Item[];
  /** Set once the draft is in storage. */
  storedId?: string | undefined;
  /** The sentence texts of the newest stored version. */
  storedTexts: string[];
  /** The sentences still marked unsupported after the last save attempt that stopped because of them. */
  blockedCount?: number | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The most sentences of an answer the judge estimate assumes to be borderline: an upper bound, not a forecast. */
const ANSWER_SENTENCE_BOUND = 12;

function estimateOf(setting: AiTaskSetting, options: Parameters<typeof planApplicationAnswer>[1]): BulkOperationPlan | undefined {
  try {
    return planApplicationAnswer(setting, options);
  } catch {
    return undefined;
  }
}

const sameTexts = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((text, index) => text === b[index]);

function Estimate({ messages, plan }: { messages: Messages; plan: BulkOperationPlan }) {
  const text = messages.applicationAnswers.cost;
  if (plan.status === "disabled") return null;
  const { estimate } = plan;
  const sentence =
    estimate.costUsd === undefined
      ? text.beforeUnknown(estimate.model)
      : plan.status === "needs-confirmation"
        ? text.beforeAbove(messages.usd(estimate.costUsd), messages.usd(plan.limitUsd))
        : text.beforeWithin(messages.usd(estimate.costUsd), messages.usd(plan.limitUsd));
  return (
    <p class="detail-note explanation-estimate" data-part="answer-estimate" data-status={plan.status}>
      {sentence}
    </p>
  );
}

function Question({ messages, plan, onConfirm, onDecline }: { messages: Messages; plan: Extract<BulkOperationPlan, { status: "needs-confirmation" }>; onConfirm: () => void; onDecline: () => void }) {
  const text = messages.applicationAnswers.cost;
  const { estimate } = plan;
  return (
    <section class="notice explanation-cost" role="alertdialog" aria-labelledby="answer-cost-title">
      <h3 id="answer-cost-title">{text.title}</h3>
      <p>{estimate.costUsd === undefined ? text.reasons["price-unknown"] : text.reasons["above-limit"]}</p>
      <ul>
        <li data-part="answer-estimate">{estimate.costUsd === undefined ? text.estimateUnknown : text.estimate(messages.usd(estimate.costUsd))}</li>
        <li data-part="answer-limit">{text.limit(messages.usd(plan.limitUsd))}</li>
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

function Flag({ sentence, messages }: { sentence: AnswerSentence; messages: Messages }) {
  const t = messages.tailorCv;
  const reasons = sentence.status === "unsupported" ? sentence.problems.map((problem) => t.unsupportedReasons[problem]).join(" ") : undefined;
  return (
    <>
      <span class={`flag ${sentence.status}`} title={reasons ?? t.statusReasons[sentence.status]}>
        {t.status[sentence.status]}
      </span>
      {sentence.note !== undefined && (
        <span class="flag not-fully-checked" data-part="note" title={messages.explanation.notFullyCheckedReason}>
          {messages.explanation.notFullyChecked}
        </span>
      )}
    </>
  );
}

/** A saved answer: its question, the current sentences with their marks, and every version for comparison. */
function SavedAnswer({ answer, messages, onReuse }: { answer: StoredApplicationAnswer; messages: Messages; onReuse: (question: string) => void }) {
  const t = messages.applicationAnswers;
  const current = answer.versions[answer.versions.length - 1];
  if (!current) return null;
  return (
    <li class="statement answer-saved" data-answer-id={answer.id}>
      <p class="statement-requirement">{answer.question}</p>
      <p class="detail-note">{t.savedOn(current.savedAt.slice(0, 10), answer.versions.length)}</p>
      <ul class="statements">
        {current.answer.sentences.map((sentence, index) => (
          <li key={index} class="statement" data-status={sentence.status}>
            <p>
              {sentence.text}
              <Flag sentence={sentence} messages={messages} />
            </p>
          </li>
        ))}
      </ul>
      {answer.versions.length > 1 && (
        <details class="answer-versions">
          <summary>{t.versions(answer.versions.length)}</summary>
          <ol>
            {answer.versions.map((version, index) => (
              <li key={index} data-edited={version.edited ? "true" : "false"}>
                <span class="statement-label">{t.versionLabel(version.savedAt.slice(0, 10), version.edited)}</span> {version.answer.sentences.map((sentence) => sentence.text).join(" ")}
              </li>
            ))}
          </ol>
        </details>
      )}
      <button type="button" data-part="reuse" onClick={() => onReuse(answer.question)}>
        {t.reuse}
      </button>
    </li>
  );
}

/**
 * The "Answer a question" part of a posting's detail page: the user pastes a question from an application form, sees the
 * estimate, and one press drafts an answer from the profile facts of the selected role variant and the posting. Every
 * sentence shows the facts it rests on and its evidence status. The user edits sentences, removes them, or confirms an
 * unsupported one; saving checks the edited sentences again on this device and stores the answer with the posting's
 * application (the draft first, an edit as a further version). Nothing is sent before the button is pressed, above the
 * task's limit (or without a price) a confirmation is asked first, and the saved answers of the application are listed
 * below, also after a reload.
 */
export function ApplicationAnswers({ posting, text, messages, actions }: Props) {
  const t = messages.applicationAnswers;
  const { variant, master, setting, plan, providerFor, store, applications, newId, now, stages } = actions;
  const [question, setQuestion] = useState("");
  const [shown, setShown] = useState<Shown | undefined>();
  const [draft, setDraft] = useState<Draft | undefined>();
  const [saved, setSaved] = useState<StoredApplicationAnswer[]>([]);
  const [hasApplication, setHasApplication] = useState<boolean | undefined>();
  const [readProblem, setReadProblem] = useState<string | undefined>();
  const [saveProblem, setSaveProblem] = useState<string | undefined>();
  const [justSaved, setJustSaved] = useState(false);
  const latest = useRef(0);
  const keys = useRef(0);
  useEffect(() => () => void (latest.current += 1), []);
  const postingId = posting.row.id;
  const postingText = text.name === "ready" ? text.text : undefined;
  const providerName = messages.setup.dialog.aiTasks.providers[setting.provider];
  const local = AI_PROVIDERS[setting.provider].local;

  const load = async (): Promise<boolean> => {
    try {
      const [application, answers] = await Promise.all([applications.get(postingId), store.listFor(postingId)]);
      setHasApplication(application !== undefined);
      setSaved(answers);
      setReadProblem(undefined);
      return application !== undefined;
    } catch (error) {
      setReadProblem(messageOf(error));
      return false;
    }
  };

  // Opening the posting reads its application and the answers saved with it; no provider call.
  useEffect(() => {
    let current = true;
    Promise.all([applications.get(postingId), store.listFor(postingId)]).then(
      ([application, answers]) => {
        if (!current) return;
        setHasApplication(application !== undefined);
        setSaved(answers);
        setReadProblem(undefined);
      },
      (error: unknown) => current && setReadProblem(messageOf(error)),
    );
    return () => {
      current = false;
    };
  }, [store, applications, postingId]);

  const options = useMemo(() => {
    if (!master || !variant || postingText === undefined || question.trim() === "") return undefined;
    return { question, variant, master, posting: { title: posting.row.title, company: posting.row.company, text: postingText } };
  }, [master, variant, postingText, question, posting.row.title, posting.row.company]);
  const estimate = useMemo(() => (plan.ready && options && question.length <= MAX_QUESTION_CHARS ? estimateOf(setting, options) : undefined), [plan.ready, options, setting, question.length]);

  // The judge stage's call for borderline sentences, when it can be made: planned here, so that it is part of the estimate shown before drafting.
  const judgePlan = useMemo(() => planJudgeBand(stages?.judge?.(), ANSWER_SENTENCE_BOUND), [stageKey(stages)]);

  const run = (provider: AiProvider) => {
    if (!options) return;
    const mine = (latest.current += 1);
    setShown({ name: "running" });
    answerApplicationQuestion(provider, { ...options, model: setting.model, ...stageOptions(stages) }).then(
      (answer) => {
        if (mine !== latest.current) return;
        setDraft({ question: options.question.trim(), original: answer, items: answer.sentences.map((sentence) => ({ key: (keys.current += 1), sentence, dirty: false, confirmed: false })), storedTexts: [] });
        setSaveProblem(undefined);
        setJustSaved(false);
        setShown(undefined);
      },
      (error: unknown) => mine === latest.current && setShown({ name: "failed", message: messageOf(error) }),
    );
  };

  const blockedMessage = () => (!plan.ready ? (plan.reason === "off" ? t.off : plan.reason === "not-set-up" ? t.notSetUp(providerName) : t.missingCapability(providerName)) : t.noKey(providerName));

  const press = () => {
    if (!options) return;
    const provider = plan.ready ? providerFor(plan.provider, AI_CALLS.applicationAnswer) : undefined;
    if (!plan.ready || !provider) {
      latest.current += 1;
      setShown({ name: "blocked", message: blockedMessage() });
      return;
    }
    let costPlan: BulkOperationPlan;
    try {
      costPlan = planApplicationAnswer(setting, options);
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

  const confirmCost = () => {
    if (shown?.name !== "confirm") return;
    const provider = plan.ready ? providerFor(plan.provider, AI_CALLS.applicationAnswer) : undefined;
    if (!provider) {
      setShown({ name: "blocked", message: t.noKey(providerName) });
      return;
    }
    run(provider);
  };

  const changeItem = (key: number, change: (item: Item) => Item) => {
    setJustSaved(false);
    setDraft((now) => (now ? { ...now, blockedCount: undefined, items: now.items.map((item) => (item.key === key ? change(item) : item)) } : now));
  };

  const save = async () => {
    if (!draft || !master) return;
    setSaveProblem(undefined);
    // The edited sentences are checked again against the profile as saved now; the others keep the verdict of the draft.
    const kept = draft.items.filter((item) => item.sentence.text.trim() !== "");
    const checked = await Promise.all(kept.map(async (item): Promise<Item> => (item.dirty ? { ...item, dirty: false, confirmed: false, sentence: await recheckSentence(master, item.sentence.text.trim(), item.sentence.factIds, stages) } : item)));
    const open = checked.filter((item) => item.sentence.status === "unsupported" && !item.confirmed).length;
    setDraft({ ...draft, items: checked, blockedCount: open > 0 ? open : undefined });
    if (open > 0 || checked.length === 0) return;
    const sentences = checked.map((item) => item.sentence);
    const answer: ApplicationAnswer = { ...draft.original, sentences };
    const texts = sentences.map((sentence) => sentence.text);
    try {
      if (!(await load())) {
        // The posting may have been marked applied since the page opened; `load` looked again and found none.
        setSaveProblem(t.noApplication);
        return;
      }
      const savedAt = new Date((now ?? Date.now)()).toISOString();
      let id = draft.storedId;
      let stored = draft.storedTexts;
      if (id === undefined) {
        id = (newId ?? (() => crypto.randomUUID()))();
        await store.save({ id, applicationId: postingId, question: draft.question, answer: draft.original, savedAt });
        stored = draft.original.sentences.map((sentence) => sentence.text);
      }
      if (!sameTexts(stored, texts)) {
        const next = await store.edit(id, answer, savedAt);
        if (next === undefined) throw new Error(t.vanished);
        stored = texts;
      }
      setDraft((now) => (now ? { ...now, items: checked, storedId: id, storedTexts: stored, blockedCount: undefined } : now));
      setJustSaved(true);
      await load();
    } catch (error) {
      setSaveProblem(t.saveFailed(messageOf(error)));
    }
  };

  const reason = !plan.ready ? (plan.reason === "off" ? t.off : plan.reason === "not-set-up" ? t.notSetUp(providerName) : t.missingCapability(providerName)) : !variant ? t.noVariant : undefined;
  const busy = shown?.name === "running" || shown?.name === "confirm";
  const list = saved.length > 0 && (
    <section class="explanation-part" aria-label={t.savedHeading} data-part="saved-answers">
      <h4>{t.savedHeading}</h4>
      <ul class="statements">
        {saved.map((answer) => (
          <SavedAnswer key={answer.id} answer={answer} messages={messages} onReuse={setQuestion} />
        ))}
      </ul>
    </section>
  );
  if (!master) {
    return (
      <AiPart class="explanation answer-application" heading={t.heading} messages={messages}>
        <p class="detail-note" data-part="unavailable">
          {t.noProfile}
        </p>
        {list}
      </AiPart>
    );
  }
  return (
    <AiPart class="explanation answer-application" forceOpen={shown !== undefined} heading={t.heading} provider={reason === undefined ? providerName : undefined} model={reason === undefined ? setting.model : undefined} messages={messages}>
      <label class="answer-question">
        <span class="statement-label">{t.questionLabel}</span>
        <textarea rows={3} maxLength={MAX_QUESTION_CHARS} value={question} placeholder={t.questionPlaceholder} onInput={(event) => setQuestion(event.currentTarget.value)} />
      </label>
      <div class="explanation-actions">
        <button type="button" class="answer-draft-button" disabled={reason !== undefined || text.name !== "ready" || question.trim() === "" || busy} title={reason ?? (text.name === "ready" ? undefined : text.name === "unavailable" ? t.noText : t.needsText)} onClick={press}>
          {draft ? t.buttonAgain : t.button}
        </button>
      </div>
      {reason !== undefined && (
        <p class="detail-note" data-part="unavailable">
          {reason}
        </p>
      )}
      {text.name === "unavailable" && <p class="detail-note">{t.noText}</p>}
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
      {reason === undefined && !local && estimate && <Estimate messages={messages} plan={estimate} />}
      {reason === undefined && judgePlan && <JudgeEstimate plan={judgePlan} text={t.cost} messages={messages} />}
      {hasApplication === false && (
        <p class="detail-note" data-part="no-application">
          {t.noApplication}
        </p>
      )}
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
      {shown?.name === "confirm" && <Question messages={messages} plan={shown.plan} onConfirm={confirmCost} onDecline={() => setShown(undefined)} />}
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
      {draft && (
        <section class="explanation-result answer-draft" aria-label={t.draftHeading}>
          <h4>{t.draftHeading}</h4>
          <p class="detail-note">{t.editHint}</p>
          <ul class="statements">
            {draft.items.map(({ key, sentence, dirty, confirmed }) => (
              <li key={key} class="statement answer-sentence" data-status={dirty ? "pending" : sentence.status}>
                <textarea rows={2} aria-label={t.sentence} value={sentence.text} onInput={(event) => changeItem(key, (item) => ({ ...item, dirty: true, confirmed: false, sentence: { ...item.sentence, text: event.currentTarget.value } }))} />
                {dirty ? <span class="detail-note" data-part="edited">{t.editedNote}</span> : <Flag sentence={sentence} messages={messages} />}
                <ul class="cv-facts" aria-label={messages.tailorCv.facts}>
                  {sentence.factIds.map((id, index) => (
                    <li key={id} data-fact-id={id}>
                      <span class="statement-label">{messages.tailorCv.facts}</span> {sentence.factTexts[index] ?? messages.tailorCv.factMissing(id)}
                    </li>
                  ))}
                </ul>
                {!dirty && sentence.status === "unsupported" && (
                  <>
                    <p class="statement-problems">{sentence.problems.map((problem) => messages.tailorCv.unsupportedReasons[problem]).join(" ")}</p>
                    <label>
                      <input type="checkbox" data-part="confirm-sentence" checked={confirmed} onChange={(event) => changeItem(key, (item) => ({ ...item, confirmed: event.currentTarget.checked }))} /> {t.keepUnsupported}
                    </label>
                  </>
                )}
                {!dirty && sentence.status === "unchecked" && <p class="detail-note">{messages.tailorCv.statusReasons.unchecked}</p>}
                <button type="button" data-part="remove-sentence" onClick={() => setDraft((now) => (now ? { ...now, blockedCount: undefined, items: now.items.filter((item) => item.key !== key) } : now))}>
                  {t.removeSentence}
                </button>
              </li>
            ))}
          </ul>
          {draft.blockedCount !== undefined && (
            <p class="notice" role="status" data-part="blocked">
              {t.blocked(draft.blockedCount)}
            </p>
          )}
          {hasApplication === false && <p class="detail-note">{t.noApplication}</p>}
          <div class="explanation-actions">
            <button type="button" class="answer-save-button" disabled={draft.items.length === 0} onClick={() => void save()}>
              {t.save}
            </button>
          </div>
          {justSaved && (
            <p class="detail-note" role="status" data-part="saved-new">
              {t.savedNew}
            </p>
          )}
          {saveProblem !== undefined && (
            <p class="problem" role="alert">
              {saveProblem}
            </p>
          )}
        </section>
      )}
      {list}
    </AiPart>
  );
}
