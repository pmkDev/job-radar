import { ADDABLE_EVENT_KINDS, MAX_EXCERPT_CHARS, rankApplicationsForMail, statusForMailClass, type Application, type ApplicationEventKind, type MailClassification, type MailRecord } from "@job-radar/core";
import { useMemo, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { Messages } from "../i18n/en.js";

/** What the dialog needs to put a confirmed mail into the log. */
export interface MailMatching {
  /** The applications of the log, newest first. */
  applications: readonly Application[];
  /** `YYYY-MM-DD`; the day the confirm step starts from. */
  today: string;
  /** Records the confirmed mail in the application; resolves to why it was refused, or undefined when it is stored. */
  record: (applicationId: string, record: MailRecord) => Promise<string | undefined>;
}

interface MailMatchStepProps {
  messages: Messages;
  result: MailClassification;
  matching: MailMatching;
  /** The text field with the redacted mail, where the user selects the excerpt. */
  mailField: RefObject<HTMLTextAreaElement | null>;
  onCancel: () => void;
}

/** The value of the status select that stores the mail as a note only. */
const NOTE_ONLY = "note";

/**
 * The step after a classification: proposes the applications that fit the company and role the mail names (ranked by
 * `rankApplicationsForMail`; none when nothing is plausible) and lets the user confirm or change the application, the
 * status, the day and the passage to keep. Nothing is written until "Save to the log"; cancelling writes nothing. What
 * is stored is the status event (or a note line) with that day and passage, never the mail.
 */
export function MailMatchStep({ messages, result, matching, mailField, onCancel }: MailMatchStepProps) {
  const text = messages.mailPaste.match;
  const kinds = messages.applicationLog.kinds;
  const proposals = useMemo(() => rankApplicationsForMail(matching.applications, { company: result.company, role: result.role }), [matching.applications, result.company, result.role]);
  const proposed = new Set(proposals.map(({ application }) => application.id));
  const [applicationId, setApplicationId] = useState(proposals[0]?.application.id ?? "");
  const [status, setStatus] = useState<ApplicationEventKind | typeof NOTE_ONLY>(statusForMailClass(result.mailClass) ?? NOTE_ONLY);
  const [on, setOn] = useState(matching.today);
  const [excerpt, setExcerpt] = useState("");
  const [selectHint, setSelectHint] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const [saved, setSaved] = useState<{ application: Application; note: boolean } | undefined>();
  const [saving, setSaving] = useState(false);

  const useSelection = () => {
    const field = mailField.current;
    const selected = field ? field.value.slice(field.selectionStart, field.selectionEnd).trim() : "";
    setSelectHint(selected === "");
    if (selected !== "") setExcerpt(selected.slice(0, MAX_EXCERPT_CHARS));
  };

  const save = async () => {
    const chosen = matching.applications.find(({ id }) => id === applicationId);
    if (!chosen || saving) return;
    setSaving(true);
    setProblem(undefined);
    try {
      const refused = await matching.record(chosen.id, {
        on,
        status: status === NOTE_ONLY ? undefined : status,
        excerpt,
        noteLabel: text.noteLabel(messages.mailPaste.classify.classes[result.mailClass]),
      });
      if (refused === undefined) setSaved({ application: chosen, note: status === NOTE_ONLY });
      else setProblem(refused);
    } finally {
      setSaving(false);
    }
  };

  if (saved) {
    const { company, title } = saved.application.snapshot;
    return (
      <section class="mail-match" aria-label={text.title} data-part="match-saved">
        <p role="status">{saved.note ? text.savedNote(company, title) : text.saved(company, title)}</p>
      </section>
    );
  }
  if (matching.applications.length === 0) {
    return (
      <section class="mail-match" aria-label={text.title} data-part="match">
        <h4>{text.title}</h4>
        <p class="detail-note">{text.noApplications}</p>
      </section>
    );
  }
  const label = (application: Application) => text.option(application.snapshot.company, application.snapshot.title);
  return (
    <section class="mail-match" aria-label={text.title} data-part="match">
      <h4>{text.title}</h4>
      <p class="detail-note">{text.hint}</p>
      {proposals.length === 0 && (
        <p class="notice" role="status" data-part="no-proposal">
          {text.noProposal}
        </p>
      )}
      <label>
        {text.application}
        <select data-part="application" value={applicationId} onChange={(event) => setApplicationId(event.currentTarget.value)}>
          <option value="" selected={applicationId === ""}>
            {text.choose}
          </option>
          {proposals.length > 0 && (
            <optgroup label={text.proposed}>
              {proposals.map(({ application, score }) => (
                <option key={application.id} value={application.id} selected={application.id === applicationId}>
                  {text.proposedOption(application.snapshot.company, application.snapshot.title, messages.mailPaste.classify.percent(score))}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label={text.others}>
            {matching.applications
              .filter(({ id }) => !proposed.has(id))
              .map((application) => (
                <option key={application.id} value={application.id} selected={application.id === applicationId}>
                  {label(application)}
                </option>
              ))}
          </optgroup>
        </select>
      </label>
      <label>
        {text.status}
        <select data-part="status" value={status} onChange={(event) => setStatus(event.currentTarget.value as ApplicationEventKind | typeof NOTE_ONLY)}>
          {ADDABLE_EVENT_KINDS.map((kind) => (
            <option key={kind} value={kind} selected={kind === status}>
              {kinds[kind]}
            </option>
          ))}
          <option value={NOTE_ONLY} selected={status === NOTE_ONLY}>
            {text.noteOnly}
          </option>
        </select>
      </label>
      {status === NOTE_ONLY && <p class="detail-note">{text.noteHint}</p>}
      <label>
        {text.day}
        <input type="date" data-part="day" value={on} onInput={(event) => setOn(event.currentTarget.value)} />
      </label>
      <label>
        {text.excerpt}
        <textarea data-part="excerpt" rows={3} maxLength={MAX_EXCERPT_CHARS} value={excerpt} onInput={(event) => setExcerpt(event.currentTarget.value)} />
      </label>
      <p class="detail-note">{text.excerptHint}</p>
      <div class="mail-paste-actions">
        <button type="button" class="plain" data-part="use-selection" onClick={useSelection}>
          {text.useSelection}
        </button>
      </div>
      {selectHint && (
        <p class="detail-note" role="status" data-part="select-hint">
          {text.selectFirst}
        </p>
      )}
      {problem !== undefined && (
        <p class="problem" role="alert" data-part="match-problem">
          {text.refused(problem)}
        </p>
      )}
      <div class="mail-paste-actions">
        <button type="button" data-part="save-match" disabled={applicationId === "" || saving} onClick={() => void save()}>
          {text.save}
        </button>
        <button type="button" class="plain" data-part="cancel-match" onClick={onCancel}>
          {text.cancel}
        </button>
      </div>
    </section>
  );
}
