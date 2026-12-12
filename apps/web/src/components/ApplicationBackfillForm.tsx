import { backfilledApplication, type Application, type BackfillProblems } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";

interface ApplicationBackfillFormProps {
  messages: Messages;
  /** A new id for each application made, so that two applications for the same company and title stay separate. */
  newId: () => string;
  /** Stores the application; resolves true once it is stored. A refusal is shown by the log, and the form stays open. */
  onAdd: (application: Application) => Promise<boolean>;
  onClose: () => void;
}

const FIELD_ORDER = ["company", "title", "url", "appliedOn"] as const;

/**
 * The form for an application sent before using job-radar: company, title, link, day and the posting text if the user
 * still has it. Nothing is stored until every field passes the core's check; the messages then stand beside the fields.
 */
export function ApplicationBackfillForm({ messages, newId, onAdd, onClose }: ApplicationBackfillFormProps) {
  const text = messages.applicationLog.backfill;
  const [company, setCompany] = useState("");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [appliedOn, setAppliedOn] = useState("");
  const [posting, setPosting] = useState("");
  const [problems, setProblems] = useState<BackfillProblems>({});
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const failed = useRef(false);
  // After a refusal, the first field with a problem takes the focus so that the message is read in place.
  useEffect(() => {
    if (!failed.current) return;
    failed.current = false;
    const first = FIELD_ORDER.find((field) => problems[field] !== undefined);
    if (first) form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  }, [problems]);
  const message = (field: (typeof FIELD_ORDER)[number]): string | undefined => {
    const problem = problems[field];
    if (problem === undefined) return undefined;
    const known: Record<string, string> = text.problems[field];
    return known[problem];
  };
  const field = (name: (typeof FIELD_ORDER)[number]) => {
    const shown = message(name);
    return { name, id: `backfill-${name}`, "aria-invalid": shown === undefined ? undefined : ("true" as const), "aria-describedby": shown === undefined ? undefined : `backfill-${name}-problem` };
  };
  const problemOf = (name: (typeof FIELD_ORDER)[number]) => {
    const shown = message(name);
    return shown === undefined ? null : (
      <p class="problem" id={`backfill-${name}-problem`} role="alert" data-field={name}>
        {shown}
      </p>
    );
  };
  return (
    <form
      ref={form}
      class="application-backfill-form"
      aria-label={text.title}
      noValidate
      onSubmit={async (event) => {
        event.preventDefault();
        if (saving) return;
        const result = backfilledApplication({ company, title, url, appliedOn, text: posting }, newId());
        if (!result.ok) {
          failed.current = true;
          setProblems(result.problems);
          return;
        }
        setProblems({});
        setSaving(true);
        const stored = await onAdd(result.application);
        setSaving(false);
        if (stored) onClose();
      }}
    >
      <h3>{text.title}</h3>
      <p class="detail-note">{text.hint}</p>
      <label>
        {text.company}
        <input type="text" {...field("company")} value={company} onInput={(event) => setCompany(event.currentTarget.value)} />
      </label>
      {problemOf("company")}
      <label>
        {text.jobTitle}
        <input type="text" {...field("title")} value={title} onInput={(event) => setTitle(event.currentTarget.value)} />
      </label>
      {problemOf("title")}
      <label>
        {text.url}
        <input type="url" inputMode="url" {...field("url")} value={url} onInput={(event) => setUrl(event.currentTarget.value)} />
      </label>
      {problemOf("url")}
      <label>
        {text.appliedOn}
        <input type="date" {...field("appliedOn")} value={appliedOn} onInput={(event) => setAppliedOn(event.currentTarget.value)} />
      </label>
      {problemOf("appliedOn")}
      <label>
        {text.text}
        <textarea name="text" rows={8} value={posting} onInput={(event) => setPosting(event.currentTarget.value)} />
      </label>
      <p class="detail-note">{text.textHint}</p>
      <div class="application-backfill-actions">
        <button type="submit" disabled={saving}>
          {saving ? text.saving : text.submit}
        </button>
        <button type="button" class="plain" onClick={onClose}>
          {text.cancel}
        </button>
      </div>
    </form>
  );
}
