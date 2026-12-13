import { type AiCallContext, AI_PROVIDERS, classifyMail, JobRadarError, MAX_MAIL_CHARS, planMailClassification, redactMail, type AiProvider, type AiTaskSetting, type BulkOperationPlan, type MailClassification, type MailRedaction } from "@job-radar/core";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { AiKeyProvider } from "../ai-keys.js";
import type { AiTaskPlan } from "../ai-task-settings.js";
import type { Messages } from "../i18n/en.js";
import { MailMatchStep, type MailMatching } from "./MailMatchStep.js";
import { PrivacyLink } from "./PrivacyLink.js";
import { AI_CALLS } from "../ai-calls.js";

/** What the dialog needs from the app to classify a mail: the mail classification task as the user set it up. */
export interface MailClassifyActions {
  /** The task's setting, and whether it can run now. */
  setting: AiTaskSetting;
  plan: AiTaskPlan;
  /** The provider adapter with the key of this visit; undefined when the key is not in memory. */
  providerFor: (provider: AiKeyProvider, context: AiCallContext) => AiProvider | undefined;
}

interface MailPasteDialogProps {
  messages: Messages;
  /** Where the mail is classified; without it the dialog only shows the redacted text. */
  classify?: MailClassifyActions | undefined;
  /** Where a confirmed mail is put into the log; without it the result is only shown. */
  matching?: MailMatching | undefined;
  onClose: () => void;
}

/** What the classify step says besides the result. `confirm`: the estimate is above the limit of the task (or has no price) and the user is asked first. */
type Shown =
  | { name: "running" }
  | { name: "confirm"; plan: Extract<BulkOperationPlan, { status: "needs-confirmation" }> }
  | { name: "notice"; message: string }
  | { name: "failed"; message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The words for what `redactMail` took out, in the order of the preview; empty when nothing was removed. */
function removedParts(removed: MailRedaction["removed"], text: Messages["mailPaste"]): string[] {
  return [
    ...(removed.emailAddresses > 0 ? [text.emailAddresses(removed.emailAddresses)] : []),
    ...(removed.phoneNumbers > 0 ? [text.phoneNumbers(removed.phoneNumbers)] : []),
    ...(removed.postalAddresses > 0 ? [text.postalAddresses(removed.postalAddresses)] : []),
    ...(removed.signature ? [text.signature] : []),
  ];
}

/**
 * The dialog of the application log that takes a pasted mail and shows it after local redaction (`redactMail`: email
 * addresses, phone numbers, the signature, postal addresses) before anything else happens. The user can edit the shown
 * text. Nothing is stored: the mail lives in this component's state until the dialog closes. Pressing "Classify mail" sends
 * the text as shown (nothing more of the mail) to the provider of the mail classification task and shows the class,
 * company, role and confidence it returns; a task that is off or without a provider answers the press with the reason,
 * and a press above the task's cost limit asks first. The result is a proposal: with `matching`, a step below it proposes
 * the application, status, day and excerpt, and only its "Save to the log" writes anything (the status event or note, never the mail).
 */
export function MailPasteDialog({ messages, classify, matching, onClose }: MailPasteDialogProps) {
  const text = messages.mailPaste;
  const t = text.classify;
  const [shown, setShown] = useState<Shown | undefined>();
  const [result, setResult] = useState<MailClassification | undefined>();
  // Only the latest request counts; a slower earlier one, or one that finishes after the dialog closed, is dropped.
  const latest = useRef(0);
  useEffect(() => () => void (latest.current += 1), []);
  const titleId = useId();
  const [pasted, setPasted] = useState("");
  const [preview, setPreview] = useState<{ edited: string; removed: MailRedaction["removed"] } | undefined>();
  const field = useRef<HTMLTextAreaElement>(null);
  // The field of the step that is showing takes the focus: the paste field at first, the preview after redaction.
  useEffect(() => field.current?.focus(), [preview === undefined]);
  const parts = preview ? removedParts(preview.removed, text) : [];
  const providerName = classify ? messages.setup.dialog.aiTasks.providers[classify.setting.provider] : "";
  const local = classify ? AI_PROVIDERS[classify.setting.provider].local : false;

  const edit = (edited: string) => {
    // A result belongs to the text it was made from.
    latest.current += 1;
    setResult(undefined);
    setShown(undefined);
    setPreview((held) => (held ? { ...held, edited } : held));
  };

  const run = (provider: AiProvider, mail: string) => {
    if (!classify) return;
    const mine = (latest.current += 1);
    setResult(undefined);
    setShown({ name: "running" });
    classifyMail(provider, { model: classify.setting.model, mail }).then(
      (classification) => {
        if (mine !== latest.current) return;
        setResult(classification);
        setShown(undefined);
      },
      (error: unknown) => {
        if (mine !== latest.current) return;
        setShown(error instanceof JobRadarError && error.code === "INVALID_MODEL_OUTPUT" ? { name: "notice", message: t.invalidAnswer } : { name: "failed", message: messageOf(error) });
      },
    );
  };

  /** The press: says why when the task cannot run, shows what redaction still takes out, asks above the cost limit, otherwise classifies. */
  const press = () => {
    if (!classify || !preview) return;
    latest.current += 1;
    setResult(undefined);
    if (!classify.plan.ready) {
      const { reason } = classify.plan;
      setShown({ name: "notice", message: reason === "off" ? t.off : reason === "not-set-up" ? t.notSetUp(providerName) : t.missingCapability(providerName) });
      return;
    }
    const provider = classify.providerFor(classify.plan.provider, AI_CALLS.mailClassification);
    if (!provider) {
      setShown({ name: "notice", message: t.noKey(providerName) });
      return;
    }
    // What is sent is what the user sees: text that redaction would still change is shown again instead of being sent.
    const mail = preview.edited.trim();
    const redacted = redactMail(mail).text;
    if (redacted !== mail) {
      setPreview({ ...preview, edited: redacted });
      setShown({ name: "notice", message: t.moreRemoved });
      return;
    }
    if (mail === "") return;
    let plan: BulkOperationPlan;
    try {
      plan = planMailClassification(classify.setting, { mail });
    } catch (error) {
      setShown({ name: "failed", message: messageOf(error) });
      return;
    }
    if (plan.status === "needs-confirmation") {
      setShown({ name: "confirm", plan });
      return;
    }
    run(provider, mail);
  };

  const confirm = () => {
    if (!classify || !preview || !classify.plan.ready) return;
    const provider = classify.providerFor(classify.plan.provider, AI_CALLS.mailClassification);
    if (!provider) {
      setShown({ name: "notice", message: t.noKey(providerName) });
      return;
    }
    run(provider, preview.edited.trim());
  };

  return (
    <section
      class="mail-paste"
      role="dialog"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <h3 id={titleId}>{preview ? text.previewTitle : text.title}</h3>
      {preview === undefined ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const { text: redacted, removed } = redactMail(pasted);
            setPreview({ edited: redacted, removed });
          }}
        >
          <p class="detail-note">{text.pasteHint}</p>
          <label>
            {text.pasteLabel}
            <textarea ref={field} rows={12} value={pasted} onInput={(event) => setPasted(event.currentTarget.value)} />
          </label>
          <div class="mail-paste-actions">
            <button type="submit" disabled={pasted.trim() === ""}>
              {text.redact}
            </button>
            <button type="button" class="plain" onClick={onClose}>
              {text.close}
            </button>
          </div>
        </form>
      ) : (
        <div>
          <p class="notice" data-part="best-effort">
            {text.bestEffort}
          </p>
          <p class="detail-note" data-part="removed" role="status">
            {parts.length === 0 ? text.nothingRemoved : text.removedSummary(parts)}
          </p>
          <label>
            {text.previewLabel}
            <textarea ref={field} rows={12} value={preview.edited} onInput={(event) => edit(event.currentTarget.value)} />
          </label>
          <p class="detail-note">{text.local}</p>
          {classify?.plan.ready && (
            <p class="detail-note" data-part={local ? "sends-local" : "sends"}>
              {local ? t.sendsLocal(providerName, classify.setting.model) : t.sends(providerName, classify.setting.model)}
            </p>
          )}
          {classify?.plan.ready && <PrivacyLink messages={messages} />}
          {shown?.name === "running" && (
            <p class="detail-note" role="status" data-part="running">
              {t.running}
            </p>
          )}
          {shown?.name === "confirm" && (
            <section class="notice" role="alertdialog" aria-labelledby={`${titleId}-cost`} data-part="cost">
              <h4 id={`${titleId}-cost`}>{t.cost.title}</h4>
              <p>{shown.plan.estimate.costUsd === undefined ? t.cost.unknown(shown.plan.estimate.model) : t.cost.above(messages.usd(shown.plan.estimate.costUsd), messages.usd(shown.plan.limitUsd))}</p>
              <div class="mail-paste-actions">
                <button type="button" data-choice="confirm" onClick={confirm}>
                  {t.cost.confirm}
                </button>
                <button type="button" class="plain" data-choice="decline" onClick={() => setShown(undefined)}>
                  {t.cost.decline}
                </button>
              </div>
            </section>
          )}
          {shown?.name === "notice" && (
            <p class="notice" role="status" data-part="classify-notice">
              {shown.message}
            </p>
          )}
          {shown?.name === "failed" && (
            <p class="problem" role="alert" data-part="classify-failed">
              {t.failed(shown.message)}
            </p>
          )}
          {result && (
            <section class="mail-result" aria-label={t.resultTitle} data-part="classification">
              <h4>{t.resultTitle}</h4>
              <dl class="facts">
                <div>
                  <dt>{t.classLabel}</dt>
                  <dd data-part="class">{t.classes[result.mailClass]}</dd>
                </div>
                <div>
                  <dt>{t.company}</dt>
                  <dd data-part="company">{result.company ?? t.unknown}</dd>
                </div>
                <div>
                  <dt>{t.role}</dt>
                  <dd data-part="role">{result.role ?? t.unknown}</dd>
                </div>
                <div>
                  <dt>{t.confidence}</dt>
                  <dd data-part="confidence">{t.percent(result.confidence)}</dd>
                </div>
              </dl>
              {result.textCut && <p class="detail-note">{t.textCut(MAX_MAIL_CHARS)}</p>}
              <p class="detail-note">{t.notSaved}</p>
            </section>
          )}
          {result && matching && <MailMatchStep messages={messages} result={result} matching={matching} mailField={field} onCancel={onClose} />}
          <div class="mail-paste-actions">
            {classify && (
              <button type="button" data-part="classify" disabled={shown?.name === "running" || shown?.name === "confirm"} onClick={press}>
                {t.button}
              </button>
            )}
            <button type="button" onClick={() => setPreview(undefined)}>
              {text.back}
            </button>
            <button type="button" class="plain" onClick={onClose}>
              {text.close}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
