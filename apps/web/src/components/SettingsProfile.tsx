import { CONTACT_KINDS, extractFacts, extractProfile, type AiPdfDocument, type FactsDraft, type Profile, type ProfileDraft, type ProfileMaster, type ProfileStore } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { cvExtractionPlan, cvPdfAllowed, extractionCostPlan, factCount, FACT_LISTS, MAX_CV_PDF_BYTES, profileFromReview, profileProblemText, profileWithAddedFacts, readCvPdf, type CvFileProblem, type FactList } from "../profile-import.js";
import { estimatesOf, type FactRecord, type ProfileSession, type Reviewed } from "../profile-session.js";
import type { useSetup } from "./use-setup.js";

interface SettingsProfileProps {
  messages: Messages;
  store: ProfileStore;
  tasks: ReturnType<typeof useSetup>["aiTasks"];
  /** The id of a profile saved for the first time; defaults to a random one. */
  newId?: () => string;
  /** Opens the "Data and privacy" page; the notice before sending links to it. The import stays as it is while the page is shown. */
  onOpenPrivacy?: () => void;
  /** Where a review in progress and the estimates of the last import are kept while the dialog is closed; without it they live as long as the page is open. */
  session?: ProfileSession | undefined;
}

type InputKind = "text" | "number" | "lines" | "level" | "contact-kind";
interface FieldSpec {
  key: string;
  input: InputKind;
  /** An empty input leaves the field out. */
  optional?: boolean;
}

const FIELDS: Record<FactList, readonly FieldSpec[]> = {
  positions: [
    { key: "title", input: "text" },
    { key: "company", input: "text" },
    { key: "start", input: "text" },
    { key: "end", input: "text", optional: true },
    { key: "summary", input: "text", optional: true },
    { key: "achievements", input: "lines" },
  ],
  skills: [
    { key: "name", input: "text" },
    { key: "years", input: "number", optional: true },
    { key: "lastUsedYear", input: "number", optional: true },
  ],
  languages: [
    { key: "name", input: "text" },
    { key: "level", input: "level" },
  ],
  education: [
    { key: "degree", input: "text" },
    { key: "institution", input: "text" },
    { key: "year", input: "number", optional: true },
  ],
  certifications: [
    { key: "name", input: "text" },
    { key: "year", input: "number", optional: true },
  ],
  contact: [
    { key: "kind", input: "contact-kind" },
    { key: "value", input: "text" },
  ],
};

const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2", "native"] as const;

type Stored = { state: "loading" } | { state: "none" } | { state: "profile"; profile: Profile } | { state: "unreadable"; message: string };
type SaveProblem = { kind: "invalid" | "failed"; message: string } | { kind: "changed" };
type Mode = "cv" | "facts";
type Source = "text" | "pdf";
const NO_FACTS: ProfileMaster = { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] };
type Stage = "paste" | "confirm" | "extracting" | "review" | "saving" | "saved";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const reviewed = (master: ProfileMaster): Reviewed => structuredClone(master) as unknown as Reviewed;
const asMaster = (facts: Reviewed): ProfileMaster => facts as unknown as ProfileMaster;

/** The first text of a fact, to name it on its remove button. */
function nameOf(fact: FactRecord, list: FactList): string {
  const key = FIELDS[list][0]?.key ?? "";
  const name = fact[key];
  return typeof name === "string" && name.trim() !== "" ? name : fact.id;
}

/**
 * The profile page: the user pastes a CV or chooses a PDF (where the provider reads PDFs), or writes facts the CV lacks.
 * Either way the user is told which provider the input goes to and confirms, sees every extracted
 * field for correction (the uncertain ones marked and first) and confirms again; only that saves the profile. New
 * facts are added to the saved profile and change none of its facts. The input stays when the extraction fails and is
 * dropped once the profile is saved.
 */
export function SettingsProfile({ messages, store, tasks, newId = () => crypto.randomUUID(), onOpenPrivacy, session }: SettingsProfileProps) {
  const text = messages.setup.dialog.profile;
  // A review kept from before the dialog was closed is shown again.
  const [stage, setStage] = useState<Stage>(() => (session?.review ? "review" : "paste"));
  const [mode, setMode] = useState<Mode>("cv");
  const [source, setSource] = useState<Source>("text");
  const [cv, setCv] = useState("");
  const [pdf, setPdf] = useState<{ name: string; document: AiPdfDocument } | undefined>();
  const [fileProblem, setFileProblem] = useState<CvFileProblem | "unreadable" | undefined>();
  const [factsText, setFactsText] = useState("");
  // Set while the review shows new facts to add to the saved profile; unset for the review of a CV.
  const [added, setAdded] = useState<FactsDraft | undefined>(() => session?.review?.added);
  // The version of the saved profile (none: undefined) the new facts were extracted against; their ids are free in it only.
  const [baseVersion, setBaseVersion] = useState<number | undefined>(() => session?.review?.baseVersion);
  const [failure, setFailure] = useState<string | undefined>();
  const [draft, setDraft] = useState<ProfileDraft | undefined>(() => session?.review?.draft);
  const [facts, setFacts] = useState<Reviewed | undefined>(() => session?.review?.facts);
  const [stored, setStored] = useState<Stored>({ state: "loading" });
  // The version of the saved profile whose facts the user agreed to replace; a profile of another version needs a new yes.
  const [replaceVersion, setReplaceVersion] = useState<number | undefined>(() => session?.review?.replaceVersion);
  const [saveProblem, setSaveProblem] = useState<SaveProblem | undefined>();
  const [result, setResult] = useState<{ profile: Profile; droppedReferences: number; addedFacts?: number | undefined } | undefined>();
  // The page may close while a request runs; its answer is then not shown.
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  // The review is kept for the next time the dialog opens, until it is saved or discarded. It is written while rendering,
  // not in an effect, so that a close right after an edit still finds it. The CV text is not kept: it is dropped with the
  // dialog, as the extraction is done and the review holds what was read from it.
  if (session) session.review = (stage === "review" || stage === "saving") && facts ? { draft, added, baseVersion, replaceVersion, facts } : undefined;

  const loadStored = () => {
    setStored({ state: "loading" });
    store.load().then(
      (profile) => alive.current && setStored(profile ? { state: "profile", profile } : { state: "none" }),
      (error: unknown) => alive.current && setStored({ state: "unreadable", message: messageOf(error) }),
    );
  };
  useEffect(loadStored, [store]);

  const plan = cvExtractionPlan(tasks.settings, tasks.configured);
  // A provider that is set up but has no key in memory (forgotten with a reload) cannot be called.
  const callable = plan.ready && tasks.canCall(plan.provider);
  const providerName = messages.setup.dialog.aiTasks.providers[tasks.settings["cv-extraction"].provider];
  const pdfAllowed = cvPdfAllowed(plan);
  // A PDF chosen for a provider that cannot read it falls back to the pasted text.
  const activeSource: Source = pdfAllowed ? source : "text";
  const input = mode === "facts" ? "facts" : activeSource === "pdf" ? "pdf" : "text";
  const hasInput = input === "facts" ? factsText.trim() !== "" : input === "pdf" ? pdf !== undefined : cv.trim() !== "";

  // Only the read of the latest chosen file counts; a slower read of an earlier one is dropped.
  const latestFile = useRef(0);
  const chooseFile = (file: File | undefined) => {
    const mine = (latestFile.current += 1);
    setPdf(undefined);
    setFileProblem(undefined);
    if (!file) return;
    readCvPdf(file).then(
      (read) => {
        if (!alive.current || mine !== latestFile.current) return;
        if ("problem" in read) setFileProblem(read.problem);
        else setPdf({ name: file.name, document: read.document });
      },
      () => alive.current && mine === latestFile.current && setFileProblem("unreadable"),
    );
  };

  const send = async () => {
    const provider = plan.ready ? tasks.providerFor(plan.provider) : undefined;
    if (!plan.ready || !provider) return setStage("paste"); // `callable` kept the button off; only a key removed in between gets here, and the page then says it is not set up.
    setFailure(undefined);
    setStage("extracting");
    try {
      if (input === "facts") {
        const saved = stored.state === "profile" ? stored.profile : undefined;
        const extracted = await extractFacts(provider, { model: plan.model, text: factsText, uiLanguage: messages.locale, existing: saved?.master ?? NO_FACTS });
        if (!alive.current) return;
        setAdded(extracted);
        setDraft(undefined);
        setBaseVersion(saved?.profileVersion);
        setFacts(reviewed(extracted.master));
      } else {
        const extracted = await extractProfile(provider, { model: plan.model, uiLanguage: messages.locale, ...(input === "pdf" && pdf ? { document: pdf.document } : { cvText: cv }) });
        if (!alive.current) return;
        setAdded(undefined);
        setDraft(extracted);
        setFacts(reviewed(extracted.master));
      }
      setReplaceVersion(undefined);
      setSaveProblem(undefined);
      setStage("review");
    } catch (error) {
      if (!alive.current) return;
      setFailure(messageOf(error));
      setStage("paste");
    }
  };

  const save = async () => {
    if (!facts) return;
    setSaveProblem(undefined);
    setStage("saving");
    const stay = (problem: SaveProblem) => {
      if (!alive.current) return;
      setSaveProblem(problem);
      setStage("review");
    };
    let current: Profile | undefined;
    try {
      current = await store.load();
    } catch (error) {
      return stay({ kind: "failed", message: messageOf(error) });
    }
    // New facts were extracted against one version of the saved profile; a profile that appeared or was saved again (in
    // another tab) since then may use their ids, so the review is discarded.
    if (added && current?.profileVersion !== baseVersion) {
      if (alive.current) setStored(current ? { state: "profile", profile: current } : { state: "none" });
      return stay({ kind: "changed" });
    }
    // Facts of a saved profile are replaced only after the user said so for this very version: a profile that appeared
    // or was saved again (in another tab) since the page was opened needs a new yes.
    if (!added && current && current.profileVersion !== replaceVersion) {
      if (alive.current) {
        setStored({ state: "profile", profile: current });
        setReplaceVersion(undefined);
      }
      return stay({ kind: "changed" });
    }
    let reviewedProfile;
    try {
      reviewedProfile = added && current ? { profile: profileWithAddedFacts(current, asMaster(facts)), droppedReferences: 0 } : profileFromReview(added ? undefined : current, asMaster(facts), newId());
    } catch (error) {
      return stay({ kind: "invalid", message: profileProblemText(error, facts, text) });
    }
    try {
      const profile = await store.save(reviewedProfile.profile);
      // Saved: the review is done, also when the dialog was closed while it saved.
      if (session) {
        session.review = undefined;
        // A CV import brings its estimates for the variant suggestions; adding facts leaves them as they were.
        const estimates = added ? undefined : estimatesOf(draft);
        if (!added) session.estimates = estimates && { profileId: profile.profileId, values: estimates };
      }
      if (!alive.current) return;
      // The CV and the facts text are not needed any more and are not kept.
      setCv("");
      setPdf(undefined);
      setFactsText("");
      setDraft(undefined);
      setAdded(undefined);
      setFacts(undefined);
      setResult({ profile, droppedReferences: reviewedProfile.droppedReferences, addedFacts: added ? factCount(asMaster(facts)) : undefined });
      setStage("saved");
    } catch (error) {
      stay({ kind: "failed", message: messageOf(error) });
    }
  };

  const restart = () => {
    setResult(undefined);
    setFailure(undefined);
    setAdded(undefined);
    setDraft(undefined);
    setFacts(undefined);
    setStage("paste");
    loadStored();
  };

  const change = (list: FactList, index: number, spec: FieldSpec, raw: string) => {
    // A message about the last save does not outlive the edit that may fix it.
    setSaveProblem((current) => (current?.kind === "changed" ? current : undefined));
    setFacts((current) => {
      if (!current) return current;
      const value: unknown = spec.input === "number" ? (raw.trim() === "" ? undefined : Number(raw)) : spec.input === "lines" ? raw.split("\n").map((line) => line.trim()).filter((line) => line !== "") : raw;
      const empty = value === undefined || (spec.optional === true && value === "");
      const facts = current[list].map((fact, at) => {
        if (at !== index) return fact;
        const { [spec.key]: _old, ...others } = fact;
        return (empty ? others : { ...others, [spec.key]: value }) as FactRecord;
      });
      return { ...current, [list]: facts };
    });
  };
  const remove = (list: FactList, index: number) =>
    setFacts((current) => (current ? { ...current, [list]: current[list].filter((_fact, at) => at !== index) } : current));

  const field = (list: FactList, index: number, fact: FactRecord, spec: FieldSpec) => {
    const label = text.fields[list][spec.key as never] as string;
    const value = fact[spec.key];
    const common = { "data-field": spec.key };
    return (
      <label class="profile-field" key={spec.key} data-kind={spec.input}>
        <span>{label}</span>
        {spec.input === "text" && (
          <input type="text" {...common} autocomplete="off" value={typeof value === "string" ? value : ""} onInput={(event) => change(list, index, spec, (event.currentTarget as HTMLInputElement).value)} />
        )}
        {spec.input === "number" && (
          <input
            type="number"
            {...common}
            step="any"
            value={typeof value === "number" ? value : ""}
            onInput={(event) => {
              const field = event.currentTarget as HTMLInputElement;
              // Text the browser cannot read as a number yet (a lone "-") is left to be finished, not erased.
              if (!field.validity.badInput) change(list, index, spec, field.value);
            }}
          />
        )}
        {spec.input === "lines" && (
          <textarea {...common} rows={3} value={Array.isArray(value) ? value.join("\n") : ""} onInput={(event) => change(list, index, spec, (event.currentTarget as HTMLTextAreaElement).value)} />
        )}
        {spec.input === "level" && (
          <select {...common} value={String(value ?? "")} onChange={(event) => change(list, index, spec, (event.currentTarget as HTMLSelectElement).value)}>
            {!LEVELS.some((level) => level === value) && <option value={String(value ?? "")}>{String(value ?? "")}</option>}
            {LEVELS.map((level) => (
              <option value={level} key={level}>
                {level === "native" ? text.levelNative : level}
              </option>
            ))}
          </select>
        )}
        {spec.input === "contact-kind" && (
          <select {...common} value={String(value ?? "")} onChange={(event) => change(list, index, spec, (event.currentTarget as HTMLSelectElement).value)}>
            {CONTACT_KINDS.map((kind) => (
              <option value={kind} key={kind}>
                {text.contactKinds[kind]}
              </option>
            ))}
          </select>
        )}
      </label>
    );
  };

  const factCard = (list: FactList, index: number, fact: FactRecord, withListName: boolean) => (
    <div class="profile-fact" key={fact.id} data-fact={fact.id} data-uncertain={fact.uncertain === true ? "true" : "false"}>
      <div class="profile-fact-head">
        {withListName && <span class="profile-fact-kind">{text.lists[list]}</span>}
        {fact.uncertain === true && <span class="profile-uncertain">{text.uncertainMark}</span>}
        <button type="button" class="plain" aria-label={text.remove(nameOf(fact, list))} onClick={() => remove(list, index)}>
          ×
        </button>
      </div>
      <div class="profile-fact-fields">{FIELDS[list].map((spec) => field(list, index, fact, spec))}</div>
    </div>
  );

  if (stage === "saved" && result) {
    return (
      <div class="profile-import" data-stage="saved">
        <p class="notice" role="status">
          {result.addedFacts === undefined ? text.saved(result.profile.profileVersion) : text.savedAdded(result.profile.profileVersion, result.addedFacts)}
        </p>
        {result.droppedReferences > 0 && <p class="setting-hint">{text.droppedReferences(result.droppedReferences)}</p>}
        <button type="button" onClick={restart}>
          {result.addedFacts === undefined ? text.importAnother : text.addMore}
        </button>
      </div>
    );
  }

  if ((stage === "review" || stage === "saving") && facts && (draft || added)) {
    const busy = stage === "saving";
    const uncertain = FACT_LISTS.flatMap((list) => facts[list].flatMap((fact, index) => (fact.uncertain === true ? [{ list, index, fact }] : [])));
    const existing = stored.state === "profile" ? stored.profile : undefined;
    const estimates = [
      draft?.seniority && text.seniority(text.seniorityLevels[draft.seniority.value], draft.seniority.uncertain === true),
      draft?.yearsOfExperience && text.years(draft.yearsOfExperience.value, draft.yearsOfExperience.uncertain === true),
    ].filter((line): line is string => typeof line === "string");
    return (
      <div class="profile-import" data-stage="review">
        <p class="setting-hint">{added ? text.addedIntro : text.reviewIntro}</p>
        {session && (
          <p class="setting-hint" data-hint="review-kept">
            {text.reviewKept}
          </p>
        )}
        {added && added.skippedDuplicates > 0 && <p class="setting-hint">{text.skippedDuplicates(added.skippedDuplicates)}</p>}
        {added && factCount(asMaster(facts)) === 0 && <p class="setting-hint">{text.nothingNew}</p>}
        {existing && !added && (
          <div class="notice" role="status">
            <label class="ai-task-switch">
              <input
                type="checkbox"
                checked={replaceVersion === existing.profileVersion}
                disabled={busy}
                onChange={(event) => setReplaceVersion((event.currentTarget as HTMLInputElement).checked ? existing.profileVersion : undefined)}
              />
              <span>{text.replaceConfirm(existing.profileVersion)}</span>
            </label>
            <p class="setting-hint">{text.replaceHint}</p>
          </div>
        )}
        {uncertain.length > 0 && (
          <section class="profile-group" data-group="uncertain">
            <h4>{text.uncertainHeading(uncertain.length)}</h4>
            {uncertain.map(({ list, index, fact }) => factCard(list, index, fact, true))}
          </section>
        )}
        {FACT_LISTS.map((list) => {
          const rest = facts[list].flatMap((fact, index) => (fact.uncertain === true ? [] : [{ index, fact }]));
          return (
            <section class="profile-group" data-group={list} key={list}>
              <h4>{text.lists[list]}</h4>
              {rest.length === 0 && facts[list].length === 0 && <p class="setting-hint">{text.empty}</p>}
              {rest.map(({ index, fact }) => factCard(list, index, fact, false))}
            </section>
          );
        })}
        {estimates.length > 0 && (
          <section class="profile-group" data-group="estimates">
            <h4>{text.estimatesHeading}</h4>
            {estimates.map((line) => (
              <p key={line}>{line}</p>
            ))}
            <p class="setting-hint">{text.estimatesHint}</p>
          </section>
        )}
        {saveProblem && (
          <p class="problem" role="alert">
            {saveProblem.kind === "changed" ? (added ? text.addedChangedMeanwhile : text.changedMeanwhile) : saveProblem.kind === "invalid" ? text.invalid(saveProblem.message) : text.saveFailed(saveProblem.message)}
          </p>
        )}
        <div class="profile-actions">
          <button type="button" disabled={busy || (added ? saveProblem?.kind === "changed" || factCount(asMaster(facts)) === 0 : existing !== undefined && replaceVersion !== existing.profileVersion)} onClick={() => void save()}>
            {busy ? text.saving : text.save}
          </button>
          <button type="button" class="plain" disabled={busy} onClick={restart}>
            {text.discard}
          </button>
        </div>
      </div>
    );
  }

  if (stage === "confirm" && plan.ready) {
    // The one call is checked against the cost limit of the task: above it, or with no known price, the user is told and the press says so.
    const costPlan = extractionCostPlan(tasks.settings["cv-extraction"], input === "facts" ? { kind: "facts", text: factsText } : input === "pdf" && pdf ? { kind: "pdf", document: pdf.document } : { kind: "text", text: cv }, messages.locale);
    const askCost = costPlan?.status === "needs-confirmation" ? costPlan : undefined;
    return (
      <div class="profile-import" data-stage="confirm">
        <p class="notice" role="status" data-notice="send">
          {input === "facts" ? text.noticeFacts(providerName, plan.model) : input === "pdf" && pdf ? text.noticeFile(providerName, plan.model, pdf.name) : text.notice(providerName, plan.model)}
        </p>
        {onOpenPrivacy && (
          <p>
            <button type="button" class="plain" data-action="privacy" onClick={onOpenPrivacy}>
              {text.privacyLink}
            </button>
          </p>
        )}
        {askCost && (
          <div class="notice" role="alert" data-notice="cost">
            <p>{askCost.estimate.costUsd === undefined ? text.cost.unknown(askCost.estimate.model) : text.cost.above(messages.usd(askCost.estimate.costUsd), messages.usd(askCost.limitUsd))}</p>
            <p class="setting-hint">{text.cost.hint}</p>
          </div>
        )}
        <div class="profile-actions">
          <button type="button" data-action="send" disabled={costPlan === undefined || costPlan.status === "disabled"} onClick={() => void send()}>
            {askCost ? text.confirmSendCost(providerName) : input === "facts" ? text.confirmSendFacts(providerName) : input === "pdf" ? text.confirmSendFile(providerName) : text.confirmSend(providerName)}
          </button>
          <button type="button" class="plain" onClick={() => setStage("paste")}>
            {text.back}
          </button>
        </div>
      </div>
    );
  }

  if (stage === "extracting") {
    return (
      <div class="profile-import" data-stage="extracting">
        <p class="setting-hint" role="status">
          {text.extracting(providerName)}
        </p>
      </div>
    );
  }

  const cannotRun = plan.ready ? (callable ? undefined : text.cannotRun.notSetUp(providerName)) : plan.reason === "off" ? text.cannotRun.off : plan.reason === "not-set-up" ? text.cannotRun.notSetUp(providerName) : text.cannotRun.missingCapability;
  const existing = stored.state === "profile" ? stored.profile : undefined;
  const blocked = stored.state === "unreadable";
  return (
    <div class="profile-import" data-stage="paste" data-mode={mode}>
      <div class="profile-modes" role="group" aria-label={text.modesLabel}>
        {(["cv", "facts"] as const).map((choice) => (
          <button type="button" class={mode === choice ? undefined : "plain"} data-mode-button={choice} aria-pressed={mode === choice} key={choice} onClick={() => setMode(choice)}>
            {text.modes[choice]}
          </button>
        ))}
      </div>
      <p class="setting-hint">{mode === "facts" ? text.factsIntro : text.intro}</p>
      {existing && <p class="setting-hint">{text.savedProfile(existing.profileVersion, existing.master.positions.length, existing.master.skills.length)}</p>}
      {stored.state === "unreadable" && (
        <p class="problem" role="alert">
          {text.storedUnreadable(stored.message)}
        </p>
      )}
      {cannotRun && (
        <p class="problem" role="status">
          {cannotRun}
        </p>
      )}
      {mode === "cv" && (
        <fieldset class="profile-source">
          <legend>{text.sourceLabel}</legend>
          <label>
            <input type="radio" name="cv-source" value="text" checked={activeSource === "text"} onChange={() => setSource("text")} />
            <span>{text.sourceText}</span>
          </label>
          <label>
            <input type="radio" name="cv-source" value="pdf" checked={activeSource === "pdf"} disabled={!pdfAllowed} onChange={() => setSource("pdf")} />
            <span>{text.sourcePdf}</span>
          </label>
          {plan.ready && !pdfAllowed && (
            <p class="setting-hint" data-hint="pdf-unavailable">
              {text.pdfUnavailable(providerName)}
            </p>
          )}
        </fieldset>
      )}
      {input === "text" && (
        <label class="profile-cv">
          <span>{text.cvLabel}</span>
          <textarea rows={12} placeholder={text.cvPlaceholder} value={cv} spellcheck={false} onInput={(event) => setCv((event.currentTarget as HTMLTextAreaElement).value)} />
        </label>
      )}
      {input === "pdf" && (
        <div class="profile-file">
          <label>
            <span>{text.pdfLabel}</span>
            <input type="file" accept="application/pdf,.pdf" onChange={(event) => chooseFile((event.currentTarget as HTMLInputElement).files?.[0])} />
          </label>
          <p class="setting-hint">{text.pdfHint(MAX_CV_PDF_BYTES / (1024 * 1024))}</p>
          {pdf && <p class="setting-hint" data-file-ready>{text.pdfReady(pdf.name)}</p>}
          {fileProblem && (
            <p class="problem" role="alert" data-file-problem={fileProblem}>
              {text.fileProblems[fileProblem](MAX_CV_PDF_BYTES / (1024 * 1024))}
            </p>
          )}
        </div>
      )}
      {input === "facts" && (
        <label class="profile-facts">
          <span>{text.factsLabel}</span>
          <textarea rows={8} placeholder={text.factsPlaceholder} value={factsText} spellcheck={false} onInput={(event) => setFactsText((event.currentTarget as HTMLTextAreaElement).value)} />
        </label>
      )}
      {failure !== undefined && (
        <p class="problem" role="alert">
          {text.failed(failure)}
        </p>
      )}
      <div class="profile-actions">
        <button type="button" disabled={!callable || blocked || !hasInput || (mode === "facts" && stored.state === "loading")} onClick={() => setStage("confirm")}>
          {mode === "facts" ? text.extractFacts : text.extract}
        </button>
      </div>
    </div>
  );
}
