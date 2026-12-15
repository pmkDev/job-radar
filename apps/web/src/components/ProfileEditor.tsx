import type { Profile, ProfileMaster, ProfileStore } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { FACT_LISTS, profileFromReview, profileProblemText, type FactList } from "../profile-import.js";
import type { FactRecord, Reviewed } from "../profile-session.js";
import { FactField, factWithField, FIELDS } from "./FactField.js";

interface ProfileEditorProps {
  messages: Messages;
  store: ProfileStore;
  /** The saved profile the editor starts from. */
  profile: Profile;
  /** Called with the profile as stored after a save. */
  onSaved: (profile: Profile) => void;
  /** Reads the saved profile again, after the one in the editor turned out to be outdated. */
  onReload: () => void;
  /** Part of the id of a fact added here; defaults to a random one. */
  newId?: () => string;
}

/** The lists shown on the page as the CV; contact details are edited beside it. */
const CV_LISTS = ["positions", "skills", "languages", "education", "certifications"] as const satisfies readonly FactList[];
const ID_PREFIX: Record<FactList, string> = { positions: "pos", skills: "skill", languages: "lang", education: "edu", certifications: "cert", contact: "contact" };
const EMPTY: Record<FactList, Omit<FactRecord, "id">> = {
  positions: { title: "", company: "", start: "", achievements: [] },
  skills: { name: "" },
  languages: { name: "", level: "B2" },
  education: { degree: "", institution: "" },
  certifications: { name: "" },
  contact: { kind: "link", value: "" },
};

type Problem = { kind: "invalid" | "failed"; message: string } | { kind: "changed" };

const draftOf = (profile: Profile): Reviewed => structuredClone(profile.master) as unknown as Reviewed;
const text = (fact: FactRecord, key: string): string => (typeof fact[key] === "string" ? (fact[key] as string) : "");
const number = (fact: FactRecord, key: string): number | undefined => (typeof fact[key] === "number" ? (fact[key] as number) : undefined);

/**
 * The saved profile shown as the CV it describes, edited where it reads: a click on an entry opens its fields in place,
 * each section adds entries, contact details are edited beside the page. The changes are a draft until Save, which
 * checks the profile like a profile file, keeps its id and role variants and drops references of variants to deleted
 * facts. A profile saved elsewhere in the meantime is not overwritten.
 */
export function ProfileEditor({ messages, store, profile, onSaved, onReload, newId = () => crypto.randomUUID() }: ProfileEditorProps) {
  const profileText = messages.setup.dialog.profile;
  const t = profileText.editor;
  const [draft, setDraft] = useState<Reviewed>(() => draftOf(profile));
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | undefined>();
  const [status, setStatus] = useState<string | undefined>();
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  // Another saved profile (a reload, or the result of a save) starts a fresh draft.
  useEffect(() => {
    setDraft(draftOf(profile));
    setDirty(false);
    setEditing(undefined);
  }, [profile]);

  const changeList = (list: FactList, change: (facts: FactRecord[]) => FactRecord[]) => {
    setDraft((current) => ({ ...current, [list]: change(current[list]) }));
    setDirty(true);
    setStatus(undefined);
    setProblem((current) => (current?.kind === "changed" ? current : undefined));
  };
  const add = (list: FactList) => {
    const id = `${ID_PREFIX[list]}-${newId().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 8)}`;
    changeList(list, (facts) => [...facts, { id, ...structuredClone(EMPTY[list]) }]);
    setEditing(id);
  };
  const remove = (list: FactList, id: string) => {
    changeList(list, (facts) => facts.filter((fact) => fact.id !== id));
    setEditing(undefined);
  };

  const save = async () => {
    setSaving(true);
    setProblem(undefined);
    setStatus(undefined);
    const stop = (found: Problem) => {
      if (!alive.current) return;
      setProblem(found);
      setSaving(false);
    };
    let current: Profile | undefined;
    try {
      current = await store.load();
    } catch (error) {
      return stop({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
    }
    if (!current || current.profileId !== profile.profileId || current.profileVersion !== profile.profileVersion) return stop({ kind: "changed" });
    let reviewed;
    try {
      reviewed = profileFromReview(current, draft as unknown as ProfileMaster, current.profileId);
    } catch (error) {
      return stop({ kind: "invalid", message: profileProblemText(error, draft, profileText) });
    }
    try {
      const saved = await store.save(reviewed.profile);
      if (!alive.current) return;
      setSaving(false);
      setStatus(t.saved(saved.profileVersion, reviewed.droppedReferences));
      onSaved(saved);
    } catch (error) {
      stop({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
    }
  };

  const detail = (list: FactList, fact: FactRecord): string => {
    switch (list) {
      case "positions":
        return `${text(fact, "start")} – ${text(fact, "end") || t.today}`;
      case "skills": {
        const years = number(fact, "years");
        const last = number(fact, "lastUsedYear");
        return [years === undefined ? "" : t.years(years), last === undefined ? "" : t.lastUsed(last)].filter(Boolean).join(", ");
      }
      case "languages":
        return text(fact, "level") === "native" ? profileText.levelNative : text(fact, "level");
      default:
        return number(fact, "year") === undefined ? "" : String(number(fact, "year"));
    }
  };
  const title = (list: FactList, fact: FactRecord): string => {
    const parts = list === "positions" ? [text(fact, "title"), text(fact, "company")] : list === "education" ? [text(fact, "degree"), text(fact, "institution")] : [text(fact, "name")];
    const shown = parts.filter((part) => part.trim() !== "").join(" · ");
    return shown === "" ? t.untitled : shown;
  };

  const fields = (list: FactList, fact: FactRecord) =>
    FIELDS[list].map((spec) => <FactField key={spec.key} text={profileText} list={list} spec={spec} fact={fact} onChange={(raw) => changeList(list, (facts) => facts.map((entry) => (entry.id === fact.id ? factWithField(entry, spec, raw) : entry)))} />);

  const entry = (list: FactList, fact: FactRecord) => {
    if (editing === fact.id) {
      return (
        <div class="cv-entry" data-fact={fact.id} data-editing="true" key={fact.id}>
          <div class="profile-fact-fields">{fields(list, fact)}</div>
          <div class="profile-actions">
            <button type="button" onClick={() => setEditing(undefined)}>
              {t.done}
            </button>
            <button type="button" class="plain" data-action="delete" onClick={() => remove(list, fact.id)}>
              {t.remove}
            </button>
          </div>
        </div>
      );
    }
    const achievements = list === "positions" && Array.isArray(fact["achievements"]) ? (fact["achievements"] as unknown[]).filter((line): line is string => typeof line === "string") : [];
    const summary = list === "positions" ? text(fact, "summary") : "";
    return (
      <button type="button" class="cv-entry" data-fact={fact.id} key={fact.id} aria-label={t.edit(title(list, fact))} onClick={() => setEditing(fact.id)}>
        <span class="cv-entry-line">
          <strong>{title(list, fact)}</strong>
          <span class="cv-muted">{detail(list, fact)}</span>
        </span>
        {summary !== "" && <span class="cv-summary">{summary}</span>}
        {achievements.length > 0 && (
          <ul>
            {achievements.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        )}
      </button>
    );
  };

  const name = draft.contact.find((fact) => fact["kind"] === "name");
  const otherContact = draft.contact.filter((fact) => fact["kind"] !== "name" && text(fact, "value").trim() !== "");
  return (
    <div class="profile-editor">
      <p class="setting-hint">{t.intro}</p>
      <div class="profile-editor-layout">
        <article class="cv-page reading">
          <header>
            <h4 class="cv-name">{name && text(name, "value").trim() !== "" ? text(name, "value") : t.noName}</h4>
            {otherContact.length > 0 && <p class="cv-muted">{otherContact.map((fact) => text(fact, "value")).join(" · ")}</p>}
          </header>
          {CV_LISTS.map((list) => (
            <section class="cv-section" data-list={list} key={list}>
              <h5>{profileText.lists[list]}</h5>
              <div class={list === "skills" ? "cv-entries cv-inline" : "cv-entries"}>{draft[list].map((fact) => entry(list, fact))}</div>
              {draft[list].length === 0 && <p class="setting-hint">{t.empty}</p>}
              <button type="button" class="plain cv-add" data-add={list} onClick={() => add(list)}>
                + {t.add[list]}
              </button>
            </section>
          ))}
        </article>
        <aside class="cv-side">
          <h5>{t.contactHeading}</h5>
          <p class="setting-hint">{t.contactHint}</p>
          {draft.contact.map((fact) => (
            <div class="cv-contact" data-fact={fact.id} key={fact.id}>
              {fields("contact", fact)}
              <button type="button" class="plain" aria-label={profileText.remove(text(fact, "value") || fact.id)} onClick={() => remove("contact", fact.id)}>
                ×
              </button>
            </div>
          ))}
          <button type="button" class="plain cv-add" data-add="contact" onClick={() => add("contact")}>
            + {t.add.contact}
          </button>
        </aside>
      </div>
      {problem && (
        <div class="problem" role="alert">
          <p>{problem.kind === "changed" ? t.changedMeanwhile : problem.kind === "invalid" ? profileText.invalid(problem.message) : t.saveFailed(problem.message)}</p>
          {problem.kind === "changed" && (
            <button type="button" class="plain" data-action="reload" onClick={() => (setProblem(undefined), onReload())}>
              {t.reload}
            </button>
          )}
        </div>
      )}
      {status && (
        <p class="notice" role="status">
          {status}
        </p>
      )}
      <div class="profile-actions profile-editor-actions">
        {dirty && <span class="setting-hint">{t.unsaved}</span>}
        <button type="button" data-action="save" disabled={!dirty || saving || problem?.kind === "changed"} onClick={() => void save()}>
          {saving ? t.saving : t.save}
        </button>
        <button type="button" class="plain" disabled={!dirty || saving} onClick={() => (setDraft(draftOf(profile)), setDirty(false), setEditing(undefined), setProblem(undefined))}>
          {t.discard}
        </button>
      </div>
    </div>
  );
}

