import { redactMail, type MailRedaction } from "@job-radar/core";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";

interface MailPasteDialogProps {
  messages: Messages;
  onClose: () => void;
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
 * text. Nothing is sent and nothing is stored: the mail lives in this component's state until the dialog closes.
 */
export function MailPasteDialog({ messages, onClose }: MailPasteDialogProps) {
  const text = messages.mailPaste;
  const titleId = useId();
  const [pasted, setPasted] = useState("");
  const [preview, setPreview] = useState<{ edited: string; removed: MailRedaction["removed"] } | undefined>();
  const field = useRef<HTMLTextAreaElement>(null);
  // The field of the step that is showing takes the focus: the paste field at first, the preview after redaction.
  useEffect(() => field.current?.focus(), [preview === undefined]);
  const parts = preview ? removedParts(preview.removed, text) : [];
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
            <textarea ref={field} rows={12} value={preview.edited} onInput={(event) => setPreview({ ...preview, edited: event.currentTarget.value })} />
          </label>
          <p class="detail-note">{text.local}</p>
          <div class="mail-paste-actions">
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
