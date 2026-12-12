import type { Messages } from "../i18n/en.js";
import type { ApplicationNoticeState } from "./use-applications.js";

interface ApplicationNoticesProps {
  messages: Messages;
  notices: ApplicationNoticeState;
}

/**
 * What the applications tell the user: that an application was made without the posting's text, that one could not be
 * saved, that earlier applied marks could not be migrated, and the question before an application with recorded
 * progress is discarded together with its applied mark.
 */
export function ApplicationNotices({ messages, notices }: ApplicationNoticesProps) {
  const text = messages.applications;
  const { question } = notices;
  return (
    <>
      {question && (
        <section class="notice rerank-confirmation" role="alertdialog" aria-labelledby="application-discard-title">
          <h3 id="application-discard-title">{text.discardTitle}</h3>
          <p>{text.discardBody(question.snapshot)}</p>
          <div class="rerank-confirmation-actions">
            <button type="button" data-choice="discard" onClick={() => notices.answer("discard")}>
              {text.discard}
            </button>
            <button type="button" data-choice="keep" onClick={() => notices.answer("keep")}>
              {text.keep}
            </button>
            <button type="button" data-choice="cancel" onClick={() => notices.answer("cancel")}>
              {text.cancel}
            </button>
          </div>
        </section>
      )}
      {notices.textMissing !== undefined && (
        <p class="notice" role="status" data-part="application-text-missing">
          {text.textMissing(notices.textMissing)}
        </p>
      )}
      {notices.migrationProblems.length > 0 && (
        <p class="problem" role="alert" data-part="application-migration-problem">
          {text.migrationFailed(notices.migrationProblems.join(" "))}
        </p>
      )}
      {notices.problem !== undefined && (
        <p class="problem" role="alert">
          {text.saveFailed(notices.problem)}
        </p>
      )}
    </>
  );
}
