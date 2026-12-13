import { stageKey, stageOptions, type EvidenceStages } from "../evidence-stages.js";
import { checkCvEvidence, explanationFacts, type CheckedCv, type CvLineRef, type CvSectionKind, type ProfileMaster, type StructuredCv } from "@job-radar/core";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { runAtsCheck, type AtsCheckResult } from "../ats-check.js";
import { DOCX_MIME_TYPE, renderCvDocx } from "../cv-docx.js";
import { PDF_MIME_TYPE, renderCvPdf } from "../cv-pdf.js";
import { downloadFile } from "../download-file.js";
import type { Messages } from "../i18n/en.js";

/** A line while it is edited: it keeps its key when it moves, so that a confirmation follows the line, not its place. */
interface DraftLine {
  key: number;
  text: string;
  factIds: string[];
  confirmed: boolean;
}

interface DraftSection {
  key: number;
  kind: CvSectionKind;
  lines: DraftLine[];
}

/** What the ATS check panel needs from the page: the must-have terms of the posting's explanation, and a way to ask for that explanation. */
export interface CvEditorAts {
  /** The must-have terms of the stored explanation of this posting for this variant; undefined when there is none. Makes no provider call. */
  mustHaveTerms: () => Promise<readonly string[] | undefined>;
  /** Starts "Explain fit" for the posting; undefined where the page cannot. */
  onExplain?: (() => void) | undefined;
}

export interface CvEditorProps {
  cv: StructuredCv;
  /** The lines of `cv` the user confirmed earlier. */
  confirmedLines: CvLineRef[];
  master: ProfileMaster;
  messages: Messages;
  /** Saves the edited CV as a new version; rejects with the reason when it cannot be saved. */
  onSave: (cv: StructuredCv, confirmedLines: CvLineRef[]) => Promise<void>;
  onCancel: () => void;
  /** The embedding and judge stages of the evidence check, as "Explain fit" uses them; without them the check is the weaker one. */
  stages?: EvidenceStages | undefined;
  /** The ATS check panel's link to the posting; without it the panel is not shown. */
  ats?: CvEditorAts | undefined;
  /** Whether `cv` (with `confirmedLines`) is a version in storage; only a CV that is can be exported. False where nothing is stored or the save failed. */
  stored?: boolean | undefined;
  /** Called after a file of the saved version was downloaded; rejects with the reason when the version could not be linked to the application. */
  onExported?: (() => Promise<void>) | undefined;
}

function draftOf(cv: StructuredCv, confirmedLines: CvLineRef[]): DraftSection[] {
  let key = 0;
  const confirmed = new Set(confirmedLines.map(({ section, line }) => `${section}:${line}`));
  return cv.sections.map((section, sectionIndex) => ({
    key: key++,
    kind: section.kind,
    lines: section.lines.map((line, lineIndex) => ({ key: key++, text: line.text, factIds: [...line.factIds], confirmed: confirmed.has(`${sectionIndex}:${lineIndex}`) })),
  }));
}

/** The draft as text, for comparing it with a saved version: sections, lines, their facts and confirmations, in order. */
function signatureOf(sections: DraftSection[]): string {
  return JSON.stringify(sections.map(({ kind, lines }) => [kind, lines.map(({ text, factIds, confirmed }) => [text, factIds, confirmed])]));
}

function moved<T>(items: T[], from: number, by: -1 | 1): T[] {
  const to = from + by;
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[from], next[to]] = [next[to] as T, next[from] as T];
  return next;
}

/**
 * The editor of a generated CV: change the text of a line, remove it, move lines and sections, and add a line with a
 * fact chosen from the profile. The draft is checked again on this device after every change (the evidence check, no
 * provider call); an unsupported line can be confirmed, which is saved with the version. Rewording a line takes its
 * confirmation back, and a confirmation is only kept for a line that is still unsupported when it is saved. Saving makes
 * a new version; the earlier ones stay.
 */
export function CvEditor({ cv, confirmedLines, master, stages, messages, onSave, onCancel, ats, stored = true, onExported }: CvEditorProps) {
  const t = messages.tailorCv.edit;
  const status = messages.tailorCv;
  const facts = useMemo(() => explanationFacts(master), [master]);
  const nextKey = useRef(1000);
  const [draft, setDraft] = useState<DraftSection[]>(() => draftOf(cv, confirmedLines));
  const [checked, setChecked] = useState<{ for: DraftSection[]; result: CheckedCv } | undefined>();
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProblem, setExportProblem] = useState<string | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  const [atsChecking, setAtsChecking] = useState(false);
  const [atsResult, setAtsResult] = useState<{ for: DraftSection[]; result: AtsCheckResult } | undefined>();
  const [atsProblem, setAtsProblem] = useState<string | undefined>();
  const [addTo, setAddTo] = useState(0);
  const [addFact, setAddFact] = useState("");
  const [addText, setAddText] = useState("");

  const asCv = (sections: DraftSection[]): StructuredCv => ({ ...cv, sections: sections.map(({ kind, lines }) => ({ kind, lines: lines.map(({ text, factIds }) => ({ text, factIds: [...factIds] })) })) });

  useEffect(() => {
    let current = true;
    checkCvEvidence(asCv(draft), master, stageOptions(stages)).then(
      (result) => current && setChecked({ for: draft, result }),
      () => current && setChecked(undefined),
    );
    return () => {
      current = false;
    };
  }, [draft, master, stageKey(stages)]);

  const result = checked?.for === draft ? checked.result : undefined;
  const change = (update: (sections: DraftSection[]) => DraftSection[]) => setDraft((now) => update(now));
  const mapLine = (sectionKey: number, lineKey: number, update: (line: DraftLine) => DraftLine) =>
    change((sections) => sections.map((section) => (section.key === sectionKey ? { ...section, lines: section.lines.map((line) => (line.key === lineKey ? update(line) : line)) } : section)));

  const unsupportedAt = (sectionIndex: number, lineIndex: number) => result?.sections[sectionIndex]?.lines[lineIndex]?.status === "unsupported";
  let open = 0;
  draft.forEach((section, sectionIndex) => section.lines.forEach((line, lineIndex) => unsupportedAt(sectionIndex, lineIndex) && !line.confirmed && (open += 1)));
  const blank = draft.some((section) => section.lines.some((line) => line.text.trim() === ""));
  const lineCount = draft.reduce((sum, section) => sum + section.lines.length, 0);

  const openLines: string[] = [];
  draft.forEach((section, sectionIndex) => section.lines.forEach((line, lineIndex) => unsupportedAt(sectionIndex, lineIndex) && !line.confirmed && openLines.push(line.text.trim() === "" ? "…" : line.text.trim())));
  // A file always matches a stored version: the draft has to be the saved one (the shown `cv` and its confirmations), and saved.
  const unsaved = signatureOf(draft) !== signatureOf(draftOf(cv, confirmedLines));
  const exportBlocked = !result || openLines.length > 0 || blank || lineCount === 0 || unsaved || !stored;

  const exportAs = (name: string, mimeType: string, render: (cv: StructuredCv) => Promise<Uint8Array>) => {
    if (exportBlocked || exporting) return;
    setExporting(true);
    setExportProblem(undefined);
    render(asCv(draft)).then(
      (bytes) => {
        downloadFile(name, bytes, mimeType);
        // The file is out; the application then points at this version, so the log shows what was sent.
        (onExported?.() ?? Promise.resolve()).then(
          () => setExporting(false),
          (error: unknown) => {
            setExporting(false);
            setExportProblem(t.linkFailed(error instanceof Error ? error.message : String(error)));
          },
        );
      },
      (error: unknown) => {
        setExporting(false);
        setExportProblem(error instanceof Error ? error.message : String(error));
      },
    );
  };

  // The check makes the PDF of the draft as shown, reads its text back and compares; it works on this device and makes no request.
  const checkAts = () => {
    if (!ats || atsChecking || blank || lineCount === 0) return;
    const checking = draft;
    setAtsChecking(true);
    setAtsProblem(undefined);
    ats
      .mustHaveTerms()
      .catch(() => undefined)
      .then((terms) => runAtsCheck(asCv(checking), terms))
      .then(
        (found) => {
          setAtsChecking(false);
          setAtsResult({ for: checking, result: found });
        },
        (error: unknown) => {
          setAtsChecking(false);
          setAtsProblem(error instanceof Error ? error.message : String(error));
        },
      );
  };

  const save = () => {
    if (!result || blank || lineCount === 0) return;
    const confirmed: CvLineRef[] = [];
    draft.forEach((section, sectionIndex) => section.lines.forEach((line, lineIndex) => line.confirmed && unsupportedAt(sectionIndex, lineIndex) && confirmed.push({ section: sectionIndex, line: lineIndex })));
    setSaving(true);
    setProblem(undefined);
    onSave(asCv(draft), confirmed).then(
      () => {
        setSaving(false);
        setJustSaved(true);
      },
      (error: unknown) => {
        setSaving(false);
        setProblem(error instanceof Error ? error.message : String(error));
      },
    );
  };

  const add = () => {
    const section = draft[addTo];
    if (!section || addText.trim() === "" || !facts.has(addFact)) return;
    const line: DraftLine = { key: nextKey.current++, text: addText.trim(), factIds: [addFact], confirmed: false };
    change((sections) => sections.map((one, index) => (index === addTo ? { ...one, lines: [...one.lines, line] } : one)));
    setAddText("");
  };

  return (
    <section class="cv-editor" aria-label={t.heading} data-part="cv-editor">
      <h4>{t.heading}</h4>
      <p class="detail-note">{t.intro}</p>
      {result && (
        <p class={open > 0 ? "notice" : "detail-note"} role="status" data-part="editor-attention">
          {open > 0 ? status.attention(open) : status.allChecked}
        </p>
      )}
      {draft.map((section, sectionIndex) => (
        <section key={section.key} class="explanation-part cv-section" data-kind={section.kind}>
          <h5>
            {cv.headings[section.kind]}
            <button type="button" data-action="section-up" aria-label={t.sectionUp(cv.headings[section.kind])} disabled={sectionIndex === 0} onClick={() => change((sections) => moved(sections, sectionIndex, -1))}>
              {t.up}
            </button>
            <button type="button" data-action="section-down" aria-label={t.sectionDown(cv.headings[section.kind])} disabled={sectionIndex === draft.length - 1} onClick={() => change((sections) => moved(sections, sectionIndex, 1))}>
              {t.down}
            </button>
          </h5>
          <ul class="statements">
            {section.lines.map((line, lineIndex) => {
              const line_ = result?.sections[sectionIndex]?.lines[lineIndex];
              const lineStatus = line_?.status;
              const unsupported = lineStatus === "unsupported";
              return (
                <li key={line.key} class="statement cv-line" data-status={lineStatus ?? "pending"} data-confirmed={unsupported && line.confirmed ? "true" : undefined}>
                  <textarea
                    class="cv-line-input"
                    aria-label={t.lineText}
                    value={line.text}
                    rows={2}
                    onInput={(event) => {
                      const text = (event.currentTarget as HTMLTextAreaElement).value;
                      mapLine(section.key, line.key, (one) => ({ ...one, text, confirmed: false }));
                    }}
                  />
                  {lineStatus !== undefined && <span class={`flag ${lineStatus}`}>{status.status[lineStatus]}</span>}
                  {line_?.note !== undefined && (
                    <span class="flag not-fully-checked" data-part="note" title={messages.explanation.notFullyCheckedReason}>
                      {messages.explanation.notFullyChecked}
                    </span>
                  )}
                  {unsupported && line.confirmed && <span class="flag confirmed" data-part="confirmed">{t.confirmedFlag}</span>}
                  <ul class="cv-facts" aria-label={status.facts}>
                    {line.factIds.map((id) => (
                      <li key={id} data-fact-id={id}>
                        <span class="statement-label">{status.facts}</span> {facts.get(id) ?? status.factMissing(id)}
                      </li>
                    ))}
                  </ul>
                  {line_ && line_.status === "unsupported" && <p class="statement-problems">{line_.problems.map((problem) => status.unsupportedReasons[problem]).join(" ")}</p>}
                  {line_ && line_.unsupportedTerms.length > 0 && <p class="statement-problems">{status.unsupportedTerms(line_.unsupportedTerms.join(", "))}</p>}
                  <div class="cv-line-actions">
                    <button type="button" data-action="up" disabled={lineIndex === 0} onClick={() => change((sections) => sections.map((one) => (one.key === section.key ? { ...one, lines: moved(one.lines, lineIndex, -1) } : one)))}>
                      {t.up}
                    </button>
                    <button type="button" data-action="down" disabled={lineIndex === section.lines.length - 1} onClick={() => change((sections) => sections.map((one) => (one.key === section.key ? { ...one, lines: moved(one.lines, lineIndex, 1) } : one)))}>
                      {t.down}
                    </button>
                    <button type="button" data-action="remove" onClick={() => change((sections) => sections.map((one) => (one.key === section.key ? { ...one, lines: one.lines.filter((other) => other.key !== line.key) } : one)))}>
                      {t.remove}
                    </button>
                    {unsupported && (
                      <button type="button" data-action="confirm" aria-pressed={line.confirmed} onClick={() => mapLine(section.key, line.key, (one) => ({ ...one, confirmed: !one.confirmed }))}>
                        {line.confirmed ? t.unconfirm : t.confirm}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <fieldset class="cv-add" data-part="add-line">
        <legend>{t.addHeading}</legend>
        <label>
          {t.addSection}
          <select value={String(addTo)} onChange={(event) => setAddTo(Number((event.currentTarget as HTMLSelectElement).value))}>
            {draft.map((section, index) => (
              <option key={section.key} value={String(index)}>
                {cv.headings[section.kind]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.addFact}
          <select value={addFact} data-field="fact" onChange={(event) => setAddFact((event.currentTarget as HTMLSelectElement).value)}>
            <option value="">{t.addFactNone}</option>
            {[...facts].map(([id, text]) => (
              <option key={id} value={id}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.addText}
          <input type="text" data-field="text" value={addText} onInput={(event) => setAddText((event.currentTarget as HTMLInputElement).value)} />
        </label>
        <button type="button" data-action="add" disabled={!draft[addTo] || addText.trim() === "" || !facts.has(addFact)} onClick={add}>
          {t.add}
        </button>
      </fieldset>
      {blank && <p class="detail-note" data-part="blank">{t.blank}</p>}
      {problem !== undefined && (
        <p class="problem" role="alert">
          {t.saveFailed(problem)}
        </p>
      )}
      {ats && (
        <section class="explanation-part cv-ats" aria-label={t.ats.heading} data-part="ats-check">
          <h5>{t.ats.heading}</h5>
          <p class="detail-note">{t.ats.intro}</p>
          <div class="explanation-cost-actions">
            <button type="button" data-action="ats-check" disabled={atsChecking || blank || lineCount === 0} onClick={checkAts}>
              {atsChecking ? t.ats.running : t.ats.run}
            </button>
          </div>
          {atsProblem !== undefined && (
            <p class="problem" role="alert" data-part="ats-problem">
              {t.ats.failed(atsProblem)}
            </p>
          )}
          {atsResult && atsResult.for !== draft && (
            <p class="detail-note" data-part="ats-stale">
              {t.ats.stale}
            </p>
          )}
          {atsResult && atsResult.for === draft && (
            <div data-part="ats-result" role="status">
              <p class={atsResult.result.layout.passed ? "detail-note" : "notice"} data-part="ats-overall">
                {t.ats.overall(atsResult.result.layout.passed)}
              </p>
              <ul class="statements" data-part="ats-rules">
                {atsResult.result.layout.rules.map((rule) => (
                  <li key={rule.rule} class="statement" data-rule={rule.rule} data-passed={rule.passed ? "true" : "false"}>
                    <span class={`flag ${rule.passed ? "supported" : "unsupported"}`}>{rule.passed ? t.ats.passed : t.ats.failedRule}</span> {t.ats.rules[rule.rule]}
                    <p class="detail-note">{rule.reason}</p>
                  </li>
                ))}
              </ul>
              {atsResult.result.coverage.available ? (
                <div data-part="ats-coverage" data-percent={atsResult.result.coverage.percent}>
                  <p>{t.ats.coverage(atsResult.result.coverage.percent, atsResult.result.coverage.found.length, atsResult.result.coverage.found.length + atsResult.result.coverage.missing.length)}</p>
                  <p class="statement-label">{t.ats.missing}</p>
                  {atsResult.result.coverage.missing.length === 0 ? (
                    <p class="detail-note">{t.ats.none}</p>
                  ) : (
                    <ul data-part="ats-missing">
                      {atsResult.result.coverage.missing.map((term) => (
                        <li key={term}>{term}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <div class="notice" data-part="ats-coverage-unavailable">
                  <p>{atsResult.result.explained ? t.ats.noTerms : t.ats.unavailable}</p>
                  {ats.onExplain && !atsResult.result.explained && (
                    <>
                      <button type="button" data-action="ats-explain" onClick={ats.onExplain}>
                        {t.ats.explain}
                      </button>
                      <p class="detail-note">{t.ats.explainHint}</p>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}
      <div class="cv-export" data-part="export">
        <div class="explanation-cost-actions">
          <button type="button" data-action="export-docx" disabled={exportBlocked || exporting} onClick={() => exportAs("cv.docx", DOCX_MIME_TYPE, renderCvDocx)}>
            {t.exportDocx}
          </button>
          <button type="button" data-action="export-pdf" disabled={exportBlocked || exporting} onClick={() => exportAs("cv.pdf", PDF_MIME_TYPE, renderCvPdf)}>
            {t.exportPdf}
          </button>
        </div>
        {unsaved && (
          <p class="notice" data-part="export-unsaved" role="status">
            {t.exportUnsaved}
          </p>
        )}
        {!unsaved && !stored && (
          <p class="notice" data-part="export-not-stored" role="status">
            {t.exportNotStored}
          </p>
        )}
        {!unsaved && justSaved && stored && (
          <p class="detail-note" data-part="export-saved" role="status">
            {t.exportSaved}
          </p>
        )}
        {openLines.length > 0 && (
          <div class="notice" data-part="export-blocked" role="status">
            <p>{t.exportBlocked(openLines.length)}</p>
            <ul>
              {openLines.map((text, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          </div>
        )}
        <p class="detail-note" data-part="export-hint">{t.exportHint}</p>
        {exportProblem !== undefined && (
          <p class="problem" role="alert">
            {t.exportFailed(exportProblem)}
          </p>
        )}
      </div>
      <div class="explanation-cost-actions">
        <button type="button" data-action="save" disabled={saving || !result || blank || lineCount === 0} onClick={save}>
          {t.save}
        </button>
        <button type="button" data-action="cancel" disabled={saving} onClick={onCancel}>
          {unsaved ? t.cancel : t.close}
        </button>
      </div>
    </section>
  );
}
