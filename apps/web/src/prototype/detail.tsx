/* PROTOTYPE (throwaway): three designs of a posting's detail view inside layout B (?detail=page|panel|split). */
import { useEffect, useState } from "preact/hooks";
import type { MarkView, Posting } from "../mark-views.js";
import { isDay } from "../marks.js";
import { CompanyAvatar, Icon, MarkButtons, type LayoutProps } from "./parts.js";

type TextState = { name: "loading" } | { name: "done"; text: string } | { name: "failed"; message: string } | { name: "none" };

const texts = new Map<string, Promise<string>>();

/** The posting's full text, loaded once per visit. */
function useText(p: LayoutProps, id: string): TextState {
  const [state, setState] = useState<TextState>({ name: "loading" });
  useEffect(() => {
    if (!p.loadText) return setState({ name: "none" });
    let current = true;
    setState({ name: "loading" });
    let promise = texts.get(id);
    if (!promise) {
      promise = p.loadText(id);
      texts.set(id, promise);
      promise.catch(() => texts.delete(id));
    }
    promise.then(
      (text) => current && setState({ name: "done", text }),
      (error: unknown) => current && setState({ name: "failed", message: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [id]);
  return state;
}

/** A short line without closing punctuation that is followed by more text reads as a heading. */
function isHeading(line: string, next: string | undefined): boolean {
  return next !== undefined && line.length <= 60 && !/[.,;!?]$/.test(line) && !/^[•\-–] /.test(line);
}

const URL_PATTERN = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g;

/** A line with its web addresses as links. */
function Linked({ text }: { text: string }) {
  const parts = text.split(URL_PATTERN);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <a key={index} href={part} target="_blank" rel="noopener noreferrer">
            {part.replace(/^https?:\/\/(www\.)?/, "")}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** The plain text (one line per block, "• " before list items) as paragraphs, headings and lists. */
function FullText({ text }: { text: string }) {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const blocks: preact.JSX.Element[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length > 0) {
      blocks.push(
        <ul key={blocks.length}>
          {list.map((item, index) => (
            <li key={index}>
              <Linked text={item} />
            </li>
          ))}
        </ul>,
      );
      list = [];
    }
  };
  lines.forEach((line, index) => {
    // "• " comes from HTML lists; "- " and "– " are lists typed as text.
    const bullet = /^[•\-–] /.exec(line);
    if (bullet) return list.push(line.slice(bullet[0].length));
    flush();
    blocks.push(isHeading(line, lines[index + 1]) ? <h3 key={blocks.length}>{line}</h3> : (
        <p key={blocks.length}>
          <Linked text={line} />
        </p>
      ));
  });
  flush();
  return <div class="pX-text">{blocks}</div>;
}

/** The text, or the original page embedded (which many boards forbid). */
function Body({ p, posting }: { p: LayoutProps; posting: Posting }) {
  const state = useText(p, posting.row.id);
  const [tab, setTab] = useState<"text" | "original">("text");
  return (
    <div class="pX-body">
      <div class="pX-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "text"} onClick={() => setTab("text")}>
          Stellentext
        </button>
        <button type="button" role="tab" aria-selected={tab === "original"} onClick={() => setTab("original")} disabled={!posting.row.url}>
          Originalseite
        </button>
      </div>
      {tab === "text" ? (
        <>
          {state.name === "loading" && (
            <div class="pX-skeleton" aria-label="Text wird geladen">
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
          )}
          {state.name === "done" && <FullText text={state.text} />}
          {state.name === "failed" && (
            <p class="p-alert">
              Der Text konnte nicht geladen werden: {state.message}
            </p>
          )}
          {state.name === "none" && <p class="p-muted">Im Snapshot gibt es keinen Stellentext.</p>}
        </>
      ) : (
        <div class="pX-frame">
          <p class="p-muted">Viele Job-Boards verbieten das Einbetten; bleibt der Rahmen leer, öffne die Stelle in einem neuen Tab.</p>
          <iframe src={posting.row.url} title={posting.row.title} sandbox="allow-scripts allow-same-origin allow-popups" referrerpolicy="no-referrer" />
        </div>
      )}
    </div>
  );
}

/** Location, work model, salary and the rest as a list of facts. */
function Facts({ p, posting }: { p: LayoutProps; posting: Posting }) {
  const { messages } = p;
  const { row } = posting;
  const facts: [string, string][] = [
    [messages.columns.locations, row.locations.join(", ") || "–"],
    [messages.columns.workModel, messages.workModels[row.workModel]],
    [messages.columns.compensation, row.compensation ?? "–"],
    [messages.columns.posted, row.postedOn ? messages.day(row.postedOn) : messages.noDate],
    [messages.filters.department, row.department ?? "–"],
    [messages.filters.employmentType, row.employmentType ?? "–"],
    [messages.columns.source, row.source],
  ];
  return (
    <dl class="pX-facts">
      {facts.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Open the posting, the marks and the application date. */
function Actions({ p, posting }: { p: LayoutProps; posting: Posting }) {
  const { messages } = p;
  const { row, mark } = posting;
  return (
    <div class="pX-actions">
      {row.url && (
        <a class="p-button primary" href={row.url} target="_blank" rel="noopener noreferrer">
          {messages.openPosting} <Icon name="external" size={16} />
        </a>
      )}
      <MarkButtons posting={posting} marking={p.marking} messages={messages} labelled />
      {mark?.kind === "applied" && mark.appliedOn !== undefined && p.marking && (
        <label class="pX-applied">
          {messages.marks.appliedOn}
          <input
            type="date"
            value={mark.appliedOn}
            onChange={(event) => {
              const { value } = event.currentTarget;
              if (isDay(value)) p.marking?.onAppliedOn(row.id, value);
            }}
          />
        </label>
      )}
    </div>
  );
}

export interface DetailProps {
  p: LayoutProps;
  posting: Posting;
  /** Back to the list (the breadcrumb's list entry, Esc and the browser's back button). */
  onClose: () => void;
  /** The neighbour in the list, if any. */
  onStep: ((by: -1 | 1) => void) | undefined;
  position: { index: number; count: number };
}

/** Jobs › Offen › Company › Title; every entry but the last leads back. */
export function Breadcrumb({ p, posting, onClose, compact = false }: { p: LayoutProps; posting: Posting; onClose: () => void; compact?: boolean }) {
  const viewName = p.messages.marks.viewNames[p.markView as MarkView];
  return (
    <nav class="pX-crumbs" aria-label="Brotkrumen">
      <ol>
        {!compact && (
          <li>
            <button type="button" onClick={onClose}>
              Jobs
            </button>
          </li>
        )}
        <li>
          <button type="button" onClick={onClose}>
            {viewName}
          </button>
        </li>
        <li>
          <button
            type="button"
            title={`Nur Jobs von ${posting.row.company}`}
            onClick={() => {
              p.setCompanyFilter(posting.row.company);
              onClose();
            }}
          >
            {posting.row.company}
          </button>
        </li>
        <li aria-current="page">{posting.row.title}</li>
      </ol>
    </nav>
  );
}

function Stepper({ onStep, position }: Pick<DetailProps, "onStep" | "position">) {
  if (!onStep) return null;
  return (
    <span class="pX-stepper">
      <button type="button" class="p-icon-button" title="Vorheriger Job (k)" disabled={position.index === 0} onClick={() => onStep(-1)}>
        ↑
      </button>
      <span class="p-muted">
        {position.index + 1} / {position.count}
      </span>
      <button type="button" class="p-icon-button" title="Nächster Job (j)" disabled={position.index >= position.count - 1} onClick={() => onStep(1)}>
        ↓
      </button>
    </span>
  );
}

/** Esc closes; j and k step through the list. */
function useDetailKeys({ onClose, onStep }: Pick<DetailProps, "onClose" | "onStep">) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, select")) return;
      if (event.key === "Escape") onClose();
      else if (event.key === "j") onStep?.(1);
      else if (event.key === "k") onStep?.(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose, onStep]);
}

function Head({ p, posting }: { p: LayoutProps; posting: Posting }) {
  return (
    <div class="pX-head">
      <CompanyAvatar name={posting.row.company} size={52} />
      <div>
        <p class="p-muted">{posting.row.company}</p>
        <h1>{posting.row.title}</h1>
      </div>
      {posting.status === "gone" && <p class="p-alert">{p.messages.marks.gone}</p>}
    </div>
  );
}

/** 1 · Page: the detail replaces the table; facts and actions in a sticky card beside the text. */
export function DetailPage(props: DetailProps) {
  const { p, posting, onClose } = props;
  useDetailKeys(props);
  return (
    <div class="pX-page">
      <div class="pX-bar">
        <button type="button" class="p-button" onClick={onClose}>
          ← Zurück
        </button>
        <Breadcrumb p={p} posting={posting} onClose={onClose} />
        <span class="p-spacer" />
        <Stepper {...props} />
      </div>
      <div class="pX-page-grid">
        <article>
          <Head p={p} posting={posting} />
          <Body p={p} posting={posting} />
        </article>
        <aside class="p-card pX-side">
          <Actions p={p} posting={posting} />
          <Facts p={p} posting={posting} />
        </aside>
      </div>
    </div>
  );
}

/** 2 · Panel: slides in over the table, which stays visible on the left. */
export function DetailPanel(props: DetailProps) {
  const { p, posting, onClose } = props;
  useDetailKeys(props);
  return (
    <div class="pX-panel-layer">
      <div class="p-backdrop" onClick={onClose} />
      <section class="pX-panel" role="dialog" aria-label={posting.row.title}>
        <header class="pX-bar">
          <Breadcrumb p={p} posting={posting} onClose={onClose} compact />
          <span class="p-spacer" />
          <Stepper {...props} />
          <button type="button" class="p-icon-button" onClick={onClose} aria-label="Schließen">
            <Icon name="close" />
          </button>
        </header>
        <div class="pX-panel-scroll">
          <Head p={p} posting={posting} />
          <Actions p={p} posting={posting} />
          <Facts p={p} posting={posting} />
          <Body p={p} posting={posting} />
        </div>
      </section>
    </div>
  );
}

/** 4 · Modal: centred over the dimmed list, like the settings dialog; text on the left, facts and actions on the right. */
export function DetailModal(props: DetailProps) {
  const { p, posting, onClose } = props;
  useDetailKeys(props);
  return (
    <div class="pT-layer">
      <div class="p-backdrop" onClick={onClose} />
      <section class="pT pM" role="dialog" aria-label={posting.row.title}>
        <header class="pT-head pM-head">
          <Breadcrumb p={p} posting={posting} onClose={onClose} />
          <span class="p-spacer" />
          <Stepper {...props} />
          <button type="button" class="p-icon-button" onClick={onClose} aria-label="Schließen">
            <Icon name="close" />
          </button>
        </header>
        <div class="pM-body">
          <article class="pM-main">
            <Head p={p} posting={posting} />
            <Body p={p} posting={posting} />
          </article>
          <aside class="pM-side">
            <Actions p={p} posting={posting} />
            <Facts p={p} posting={posting} />
          </aside>
        </div>
      </section>
    </div>
  );
}

/** 3 · Split: a narrow list on the left stays clickable; the detail fills the rest. */
export function DetailSplit(props: DetailProps) {
  const { p, posting, onClose } = props;
  useDetailKeys(props);
  return (
    <div class="pX-split">
      <div class="pX-split-detail">
        <div class="pX-bar">
          <Breadcrumb p={p} posting={posting} onClose={onClose} />
          <span class="p-spacer" />
          <Stepper {...props} />
          <button type="button" class="p-icon-button" onClick={onClose} aria-label="Schließen">
            <Icon name="close" />
          </button>
        </div>
        <Head p={p} posting={posting} />
        <Actions p={p} posting={posting} />
        <Facts p={p} posting={posting} />
        <Body p={p} posting={posting} />
      </div>
    </div>
  );
}

/** The narrow list of the split design. */
export function SplitList({ p, selectedId, onSelect }: { p: LayoutProps; selectedId: string; onSelect: (id: string) => void }) {
  useEffect(() => {
    document.querySelector(".pX-list [aria-current='true']")?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);
  return (
    <div class="pX-list p-card">
      {p.shown.map((posting) => (
        <button type="button" key={posting.row.id} aria-current={posting.row.id === selectedId} data-mark={posting.mark?.kind} onClick={() => onSelect(posting.row.id)}>
          <CompanyAvatar name={posting.row.company} size={28} />
          <span>
            <b>{posting.row.title}</b>
            <span class="p-muted">
              {posting.row.company} · {posting.row.postedOn ? p.messages.day(posting.row.postedOn) : ""}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
