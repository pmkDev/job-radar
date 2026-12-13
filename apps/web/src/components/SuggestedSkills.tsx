import type { SuggestedSkill } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";

interface SuggestedSkillsProps {
  suggestions: readonly SuggestedSkill[];
  messages: Messages;
  /** Adds the skill to the master profile; rejects with the reason it could not. */
  onConfirm: (skill: string) => Promise<void>;
}

/**
 * The skills a posting asks for and the profile does not list, as questions ("Do you have X?") with the reason and the
 * quote. A quote that is not in the posting is flagged like any other. One click adds the skill; nothing is added before.
 */
export function SuggestedSkills({ suggestions, messages, onConfirm }: SuggestedSkillsProps) {
  const text = messages.explanation;
  const t = text.skills;
  // One confirmation at a time, so a double click cannot add twice.
  const [busy, setBusy] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  const working = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  if (suggestions.length === 0) return null;

  const confirm = async (skill: string) => {
    if (working.current) return;
    working.current = true;
    setBusy(skill);
    setFailure(undefined);
    try {
      await onConfirm(skill);
    } catch (error) {
      if (alive.current) setFailure(t.failed(error instanceof Error ? error.message : String(error)));
    } finally {
      working.current = false;
      if (alive.current) setBusy(undefined);
    }
  };

  return (
    <section class="explanation-part suggested-skills" aria-label={t.heading} data-part="suggested-skills">
      <h4>{t.heading}</h4>
      <p class="detail-note">{t.intro}</p>
      <ul class="statements">
        {suggestions.map((suggestion) => (
          <li key={suggestion.skill} class="statement suggested-skill" data-skill={suggestion.skill} data-quote-in-posting={String(suggestion.quoteInPosting)}>
            <p class="statement-requirement">
              {t.question(suggestion.skill)}
              {!suggestion.quoteInPosting && (
                <span class="flag unsupported" title={text.unsupportedReasons["quote-not-in-posting"]}>
                  {text.unsupported}
                </span>
              )}
            </p>
            <p class="statement-reason">
              <span class="statement-label">{t.reasonLabel}</span> {suggestion.reason}
            </p>
            <p class="statement-quote">
              <span class="statement-label">{text.quote}</span> <q>{suggestion.quote}</q>
            </p>
            {!suggestion.quoteInPosting && <p class="statement-problems">{text.unsupportedReasons["quote-not-in-posting"]}</p>}
            <button type="button" class="confirm-skill" disabled={busy !== undefined} onClick={() => void confirm(suggestion.skill)}>
              {busy === suggestion.skill ? t.adding : t.confirm(suggestion.skill)}
            </button>
          </li>
        ))}
      </ul>
      <p class="detail-note">{t.hint}</p>
      {failure && (
        <p class="problem" role="alert">
          {failure}
        </p>
      )}
    </section>
  );
}
