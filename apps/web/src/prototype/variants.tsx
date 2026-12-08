/* PROTOTYPE (throwaway): the four layouts. See parts.tsx for the question. */
import { ROLE_PRESETS, WORK_MODELS } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";
import { MARK_VIEWS, type MarkView, type Posting } from "../mark-views.js";
import { isDay } from "../marks.js";
import {
  CompanyAvatar,
  Icon,
  MarkButtons,
  Overlays,
  Sheet,
  SortSelect,
  SourceSummary,
  StateDot,
  pushParam,
  statusText,
  useParam,
  writeParam,
  type LayoutProps,
} from "./parts.js";
import { DetailModal, DetailPage, DetailPanel, DetailSplit, SplitList } from "./detail.js";
import { CompanySearch } from "./company-search.js";
import { SettingsDialog, type SettingsSection } from "./settings.js";

const VIEW_ICONS: Record<MarkView, string> = { open: "inbox", interesting: "star", applied: "check", hidden: "hide", all: "layers" };

function toggleRole(p: LayoutProps, id: string) {
  const { roles } = p.filters;
  p.changeFilters({ ...p.filters, roles: roles.includes(id) ? roles.filter((role) => role !== id) : [...roles, id] });
}

function SearchInput({ p, placeholder, class: className }: { p: LayoutProps; placeholder: string; class: string }) {
  return (
    <label class={className}>
      <Icon name="search" size={16} />
      <input type="search" placeholder={placeholder} aria-label={p.messages.filters.text} value={p.filters.text} onInput={(event) => p.changeFilters({ ...p.filters, text: event.currentTarget.value })} />
    </label>
  );
}

function meta(p: LayoutProps, { row }: Posting): string[] {
  return [row.locations.join(", "), p.messages.workModels[row.workModel], row.postedOn ? p.messages.day(row.postedOn) : ""].filter((part) => part !== "");
}

function Empty(p: LayoutProps) {
  if (!p.known) return <p class="p-empty">{statusText(p)}</p>;
  if (p.total === 0) return <p class="p-empty">{p.messages.noJobs}</p>;
  return <p class="p-empty">{p.listed === 0 ? p.messages.marks.emptyList : p.messages.noJobsMatch}</p>;
}

/* ───────────── A: Topbar ───────────── */

export function VariantA(p: LayoutProps) {
  const { messages } = p;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dialog, setDialog] = useState<SettingsSection | undefined>();
  // The assistant replaces the dialog when it is started from there.
  useEffect(() => {
    if (p.setupView === "assistant") setDialog(undefined);
  }, [p.setupView]);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  return (
    <div class="pA">
      <header class="pA-nav">
        <div class="pA-nav-inner">
          <span class="p-brand">
            <Icon name="radar" size={22} /> job-radar
          </span>
          <nav class="pA-tabs" aria-label={messages.marks.views}>
            {MARK_VIEWS.map((view) => (
              <button type="button" key={view} aria-pressed={view === p.markView} onClick={() => p.onSelectView(view)}>
                {messages.marks.viewNames[view]}
                <span class="p-count">{p.counts[view]}</span>
              </button>
            ))}
          </nav>
          <span class="p-spacer" />
          <SearchInput p={p} placeholder="Jobs durchsuchen …" class="pA-search" />
          <button type="button" class="p-ghost" onClick={() => setSourcesOpen((open) => !open)} aria-expanded={sourcesOpen}>
            <SourceSummary sources={p.sources} />
          </button>
          <button type="button" class="p-icon-button" title={messages.refresh} onClick={p.refresh} disabled={p.phase.name === "loading"}>
            <span class={p.phase.name === "loading" ? "p-spin" : ""}>
              <Icon name="refresh" />
            </span>
          </button>
          <button type="button" class="p-icon-button" title={messages.companies.open} onClick={p.toggleCompanies}>
            <Icon name="building" />
          </button>
          {p.toggleSettings && (
            <button type="button" class="p-icon-button" title={messages.setup.settingsOpen} onClick={p.toggleSettings}>
              <Icon name="settings" />
            </button>
          )}
        </div>
        {sourcesOpen && <div class="pA-sources">{p.slots.sourceList}</div>}
      </header>
      <main class="pA-main">
        {p.slots.banner}
        {p.slots.problem}
        <section class="pA-hero">
          <div>
            <h1>{messages.marks.viewNames[p.markView]}</h1>
            <p class="p-muted" role="status">
              {statusText(p)}
            </p>
          </div>
          <div class="pA-hero-actions">
            <SortSelect {...p} />
            <button type="button" class="p-button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
              <Icon name="filter" size={16} /> Filter
              {p.activeFilterCount > 0 && <span class="p-badge">{p.activeFilterCount}</span>}
            </button>
          </div>
        </section>
        <div class="pA-chips">
          {ROLE_PRESETS.map((preset) => (
            <button type="button" class="p-chip" key={preset.id} aria-pressed={p.filters.roles.includes(preset.id)} onClick={() => toggleRole(p, preset.id)}>
              {messages.roleLabel(preset)}
            </button>
          ))}
        </div>
        {filtersOpen && <div class="p-card pA-filters">{p.slots.filterBar}</div>}
        <div class="p-card pA-list">
          {p.shown.length === 0 ? (
            <Empty {...p} />
          ) : (
            p.shown.map((posting) => (
              <div class="pA-row" key={posting.row.id} data-mark={posting.mark?.kind} data-status={posting.status}>
                <CompanyAvatar name={posting.row.company} />
                <div class="pA-row-main">
                  <a class="pA-title" href={posting.row.url ?? "#"} target="_blank" rel="noopener noreferrer">
                    {posting.row.title}
                  </a>
                  <span class="p-muted">
                    <strong>{posting.row.company}</strong> · {posting.row.locations.join(", ") || "–"}
                  </span>
                </div>
                <span class="p-tag" data-model={posting.row.workModel}>
                  {messages.workModels[posting.row.workModel]}
                </span>
                <span class="pA-salary">{posting.row.compensation ?? ""}</span>
                <span class="pA-date p-muted">{posting.row.postedOn ? messages.day(posting.row.postedOn) : messages.noDate}</span>
                <span class="pA-source p-muted">{posting.row.source}</span>
                <MarkButtons posting={posting} marking={p.marking} messages={messages} />
              </div>
            ))
          )}
        </div>
        {p.slots.footer}
      </main>
      <Overlays {...p} />
    </div>
  );
}

/* ───────────── B: Sidebar ───────────── */

export function VariantB(p: LayoutProps) {
  const { messages } = p;
  const design = useParam("detail", "panel");
  const jobId = useParam("job", "");
  const index = p.shown.findIndex(({ row }) => row.id === jobId);
  // A posting that leaves the list (marked hidden in "Open") stays open until the detail is closed.
  const last = useRef<Posting | undefined>(undefined);
  const found = index >= 0 ? p.shown[index] : undefined;
  const posting = found ?? (last.current?.row.id === jobId ? last.current : undefined);
  last.current = posting;
  const open = (id: string) => pushParam("job", id);
  // Back to where the detail was opened from; a detail opened from a link gets a new entry instead.
  const close = () => (history.state?.detail ? history.back() : pushParam("job", undefined));
  const onStep = (by: -1 | 1) => {
    const next = p.shown[index + by];
    if (next) writeParam("job", next.row.id);
  };
  const detailProps = posting && { p, posting, onClose: close, onStep: found ? onStep : undefined, position: { index, count: p.shown.length } };
  const openFromTable = (event: MouseEvent) => {
    const target = event.target as Element;
    if (target.closest("a, button, input, label")) return;
    const tr = target.closest("tbody tr");
    if (!tr?.parentElement) return;
    const row = p.shown[[...tr.parentElement.children].indexOf(tr)];
    if (row) open(row.row.id);
  };
  const page = detailProps && design === "page";
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dialog, setDialog] = useState<SettingsSection | undefined>();
  // The assistant replaces the dialog when it is started from there.
  useEffect(() => {
    if (p.setupView === "assistant") setDialog(undefined);
  }, [p.setupView]);
  const split = detailProps && design === "split";
  return (
    <div class="pB">
      <aside class="pB-side">
        <span class="p-brand">
          <span class="pB-logo">
            <Icon name="radar" size={18} />
          </span>
          job-radar
        </span>
        <nav aria-label={messages.marks.views}>
          <p class="pB-group">Listen</p>
          {MARK_VIEWS.map((view) => (
            <button type="button" key={view} class="pB-item" aria-pressed={view === p.markView} onClick={() => p.onSelectView(view)}>
              <Icon name={VIEW_ICONS[view]} size={16} />
              <span>{messages.marks.viewNames[view]}</span>
              <span class="p-count">{p.counts[view]}</span>
            </button>
          ))}
          <p class="pB-group">Quellen</p>
          <ul class="pB-sources">
            {p.sources?.map((line) => {
              // A source without jobs is not in the filter's options, so it cannot be selected.
              const selectable = p.options.sources.some(({ id }) => id === line.source);
              const active = p.sourceSet.includes(line.source) || p.filters.source === line.source;
              return (
                <li key={line.source}>
                  <button
                    type="button"
                    class="pB-source"
                    title={`${messages.sourceStates[line.state]}${selectable ? ` · ${messages.filters.source}: ${line.label}` : ""}`}
                    aria-pressed={active}
                    disabled={!selectable}
                    onClick={() => p.toggleSource(line.source)}
                  >
                    <StateDot state={line.state} />
                    <span>{line.label}</span>
                    <span class="p-count">{line.jobs > 0 ? line.jobs : ""}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <div class="pB-bottom">
          <button type="button" class="pB-item" aria-pressed={dialog === "companies"} onClick={() => setDialog("companies")}>
            <Icon name="building" size={16} />
            <span>{messages.companies.open}</span>
            <span class="p-count">{p.companyCount}</span>
          </button>
          {p.settingsApi && (
            <button type="button" class="pB-item" aria-pressed={dialog !== undefined && dialog !== "companies"} onClick={() => setDialog("appearance")}>
              <Icon name="settings" size={16} />
              <span>{messages.setup.settingsOpen}</span>
            </button>
          )}
        </div>
      </aside>
      <main class={split ? "pB-main pB-main-split" : "pB-main"}>
        {page && <DetailPage {...detailProps} />}
        {!page && (
          <>
        <header class="pB-top">
          <h1 class="pB-title">{messages.marks.viewNames[p.markView]}</h1>
          <div class="pB-searchbar">
            <SearchInput p={p} placeholder="Jobs suchen: Titel oder Team" class="pC-search-field" />
            <button type="button" class="pC-search-go" aria-label="Filter" title="Filter und Firmensuche" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
              <Icon name="filter" />
              {p.activeFilterCount > 0 && <span class="p-badge">{p.activeFilterCount}</span>}
            </button>
          </div>
          <span class="pB-status">
            <span class="p-muted" role="status">
              {statusText(p)}
            </span>
            <button type="button" class="p-icon-button" title={messages.refresh} aria-label={messages.refresh} onClick={p.refresh} disabled={p.phase.name === "loading"}>
              <span class={p.phase.name === "loading" ? "p-spin" : ""}>
                <Icon name="refresh" size={16} />
              </span>
            </button>
          </span>
        </header>
        {p.slots.banner}
        {p.slots.problem}
        <div class="pB-toolbar" data-open={filtersOpen || undefined}>
          {filtersOpen && <CompanySearch p={p} />}
          {p.slots.filterBar}
          {p.companyFilter !== undefined && (
            <ul class="active-filters pB-source-chips" aria-label="Firma">
              <li>
                <button type="button" class="chip removable" aria-label={messages.filters.clear(`Firma: ${p.companyFilter}`)} onClick={() => p.setCompanyFilter(undefined)}>
                  Firma: {p.companyFilter}
                  <span aria-hidden="true"> ×</span>
                </button>
              </li>
            </ul>
          )}
          {p.sourceSet.length > 0 && (
            <ul class="active-filters pB-source-chips" aria-label={messages.filters.source}>
              {p.sourceSet.map((id) => {
                const label = p.sources?.find(({ source }) => source === id)?.label ?? id;
                return (
                  <li key={id}>
                    <button type="button" class="chip removable" aria-label={messages.filters.clear(`${messages.filters.source}: ${label}`)} onClick={() => p.toggleSource(id)}>
                      {messages.filters.source}: {label}
                      <span aria-hidden="true"> ×</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {split ? (
          <div class="pX-split-grid">
            <SplitList p={p} selectedId={detailProps.posting.row.id} onSelect={(id) => writeParam("job", id)} />
            <DetailSplit {...detailProps} />
          </div>
        ) : (
          <div class="p-card pB-table" onClick={openFromTable}>
            {p.shown.length === 0 ? <Empty {...p} /> : p.slots.jobTable}
          </div>
        )}
        {p.slots.footer}
          </>
        )}
      </main>
      {detailProps && design === "panel" && <DetailPanel {...detailProps} />}
      {detailProps && design === "modal" && <DetailModal {...detailProps} />}
      {dialog && p.settingsApi && (
        <SettingsDialog api={p.settingsApi} messages={messages} section={dialog} onSection={setDialog} onClose={() => setDialog(undefined)} companyPanel={p.slots.companyPanel} />
      )}
      {dialog === "companies" && !p.settingsApi && (
        <Sheet title={messages.companies.open} onClose={() => setDialog(undefined)} wide>
          {p.slots.companyPanel}
        </Sheet>
      )}
      <Overlays {...p} />
    </div>
  );
}

/* ───────────── C: Feed with hamburger ───────────── */

export function VariantC(p: LayoutProps) {
  const { messages } = p;
  const [drawer, setDrawer] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dialog, setDialog] = useState<SettingsSection | undefined>();
  // The assistant replaces the dialog when it is started from there.
  useEffect(() => {
    if (p.setupView === "assistant") setDialog(undefined);
  }, [p.setupView]);
  const go = (action: () => void) => () => {
    action();
    setDrawer(false);
  };
  return (
    <div class="pC">
      <header class="pC-top">
        <button type="button" class="p-icon-button" aria-label="Menü" aria-expanded={drawer} onClick={() => setDrawer((open) => !open)}>
          <Icon name="menu" size={22} />
        </button>
        <span class="p-brand">
          <Icon name="radar" size={24} /> job-radar
        </span>
        <div class="pC-search">
          <SearchInput p={p} placeholder="Suchen" class="pC-search-field" />
          <button type="button" class="pC-search-go" aria-label="Filter" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}>
            <Icon name="filter" />
            {p.activeFilterCount > 0 && <span class="p-badge">{p.activeFilterCount}</span>}
          </button>
        </div>
        <button type="button" class="p-icon-button" title={messages.refresh} onClick={p.refresh} disabled={p.phase.name === "loading"}>
          <span class={p.phase.name === "loading" ? "p-spin" : ""}>
            <Icon name="refresh" />
          </span>
        </button>
      </header>
      <nav class="pC-rail" aria-label={messages.marks.views}>
        {MARK_VIEWS.map((view) => (
          <button type="button" key={view} aria-pressed={view === p.markView} onClick={() => p.onSelectView(view)}>
            <Icon name={VIEW_ICONS[view]} size={20} />
            <span>{messages.marks.viewNames[view]}</span>
          </button>
        ))}
      </nav>
      {drawer && (
        <Sheet title="job-radar" onClose={() => setDrawer(false)} side="start">
          <nav class="pC-drawer">
            {MARK_VIEWS.map((view) => (
              <button type="button" key={view} aria-pressed={view === p.markView} onClick={go(() => p.onSelectView(view))}>
                <Icon name={VIEW_ICONS[view]} />
                <span>{messages.marks.viewNames[view]}</span>
                <span class="p-count">{p.counts[view]}</span>
              </button>
            ))}
            <hr />
            <button type="button" onClick={go(p.toggleCompanies)}>
              <Icon name="building" />
              <span>{messages.companies.open}</span>
              <span class="p-count">{p.companyCount}</span>
            </button>
            {p.toggleSettings && (
              <button type="button" onClick={go(p.toggleSettings)}>
                <Icon name="settings" />
                <span>{messages.setup.settingsOpen}</span>
              </button>
            )}
            <hr />
            <p class="pC-drawer-title">Quellen</p>
            {p.slots.sourceList}
          </nav>
        </Sheet>
      )}
      <main class="pC-main">
        <div class="pC-chips">
          <button type="button" class="p-chip" aria-pressed={p.filters.roles.length === 0 && p.filters.workModel === ""} onClick={() => p.changeFilters({ ...p.filters, roles: [], workModel: "" })}>
            Alle
          </button>
          {WORK_MODELS.filter((model) => model !== "unknown").map((model) => (
            <button type="button" class="p-chip" key={model} aria-pressed={p.filters.workModel === model} onClick={() => p.changeFilters({ ...p.filters, workModel: p.filters.workModel === model ? "" : model })}>
              {messages.workModels[model]}
            </button>
          ))}
          <span class="pC-chip-sep" />
          {ROLE_PRESETS.map((preset) => (
            <button type="button" class="p-chip" key={preset.id} aria-pressed={p.filters.roles.includes(preset.id)} onClick={() => toggleRole(p, preset.id)}>
              {messages.roleLabel(preset)}
            </button>
          ))}
        </div>
        {filtersOpen && <div class="p-card pC-filters">{p.slots.filterBar}</div>}
        {p.slots.banner}
        {p.slots.problem}
        <div class="pC-status">
          <span class="p-muted" role="status">
            {statusText(p)}
          </span>
          <SortSelect {...p} />
        </div>
        {p.shown.length === 0 ? (
          <Empty {...p} />
        ) : (
          <div class="pC-grid">
            {p.shown.map((posting) => (
              <article class="pC-card" key={posting.row.id} data-mark={posting.mark?.kind}>
                <a class="pC-thumb" href={posting.row.url ?? "#"} target="_blank" rel="noopener noreferrer" style={{ "--h": [...posting.row.company].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0) }}>
                  <span>{posting.row.company}</span>
                  {posting.row.compensation && <em>{posting.row.compensation}</em>}
                  <b class="pC-model">{messages.workModels[posting.row.workModel]}</b>
                </a>
                <div class="pC-body">
                  <CompanyAvatar name={posting.row.company} size={32} />
                  <div>
                    <a class="pC-title" href={posting.row.url ?? "#"} target="_blank" rel="noopener noreferrer">
                      {posting.row.title}
                    </a>
                    <p class="p-muted">{posting.row.company}</p>
                    <p class="p-muted">{meta(p, posting).join(" · ")}</p>
                  </div>
                </div>
                <div class="pC-actions">
                  <MarkButtons posting={posting} marking={p.marking} messages={messages} />
                </div>
              </article>
            ))}
          </div>
        )}
        {p.slots.footer}
      </main>
      <Overlays {...p} companiesSide="end" />
    </div>
  );
}

/* ───────────── D: Inbox split ───────────── */

export function VariantD(p: LayoutProps) {
  const { messages } = p;
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [menu, setMenu] = useState(false);
  const selected = p.shown.find(({ row }) => row.id === selectedId) ?? p.shown[0];
  return (
    <div class="pD">
      <header class="pD-top">
        <span class="p-brand">
          <Icon name="radar" size={20} /> job-radar
        </span>
        <div class="pD-segments" role="group" aria-label={messages.marks.views}>
          {MARK_VIEWS.map((view) => (
            <button type="button" key={view} aria-pressed={view === p.markView} onClick={() => p.onSelectView(view)}>
              {messages.marks.viewNames[view]} <span class="p-count">{p.counts[view]}</span>
            </button>
          ))}
        </div>
        <span class="p-spacer" />
        <SourceSummary sources={p.sources} />
        <button type="button" class="p-icon-button" title={messages.refresh} onClick={p.refresh} disabled={p.phase.name === "loading"}>
          <span class={p.phase.name === "loading" ? "p-spin" : ""}>
            <Icon name="refresh" />
          </span>
        </button>
        <div class="pD-menu">
          <button type="button" class="p-icon-button" aria-label="Menü" aria-expanded={menu} onClick={() => setMenu((open) => !open)}>
            <Icon name="menu" />
          </button>
          {menu && (
            <div class="pD-menu-pop" onClick={() => setMenu(false)}>
              <button type="button" onClick={p.toggleCompanies}>
                <Icon name="building" size={16} /> {messages.companies.open} ({p.companyCount})
              </button>
              {p.toggleSettings && (
                <button type="button" onClick={p.toggleSettings}>
                  <Icon name="settings" size={16} /> {messages.setup.settingsOpen}
                </button>
              )}
            </div>
          )}
        </div>
      </header>
      {p.slots.banner}
      {p.slots.problem}
      <div class="pD-cols">
        <aside class="pD-filters">
          <SearchInput p={p} placeholder="Suchen …" class="pD-search" />
          {p.slots.filterBar}
        </aside>
        <section class="pD-list" aria-label={messages.tableLabel}>
          <div class="pD-list-head">
            <span class="p-muted" role="status">
              {statusText(p)}
            </span>
            <SortSelect {...p} />
          </div>
          {p.shown.length === 0 ? (
            <Empty {...p} />
          ) : (
            p.shown.map((posting) => (
              <button type="button" key={posting.row.id} class="pD-item" aria-current={posting === selected} data-mark={posting.mark?.kind} onClick={() => setSelectedId(posting.row.id)}>
                <CompanyAvatar name={posting.row.company} size={32} />
                <span class="pD-item-main">
                  <span class="pD-item-title">{posting.row.title}</span>
                  <span class="p-muted">
                    {posting.row.company} · {posting.row.locations[0] ?? messages.workModels[posting.row.workModel]}
                  </span>
                </span>
                <span class="pD-item-date p-muted">{posting.row.postedOn ? messages.day(posting.row.postedOn) : ""}</span>
                {posting.mark && <span class="pD-item-mark" data-kind={posting.mark.kind} />}
              </button>
            ))
          )}
        </section>
        <section class="pD-detail">
          {selected ? (
            <article>
              <div class="pD-detail-head">
                <CompanyAvatar name={selected.row.company} size={56} />
                <div>
                  <p class="p-muted">{selected.row.company}</p>
                  <h1>{selected.row.title}</h1>
                </div>
              </div>
              {selected.status === "gone" && <p class="p-alert">{messages.marks.gone}</p>}
              <dl class="pD-facts">
                <div>
                  <dt>
                    <Icon name="pin" size={14} /> {messages.columns.locations}
                  </dt>
                  <dd>{selected.row.locations.join(", ") || "–"}</dd>
                </div>
                <div>
                  <dt>{messages.columns.workModel}</dt>
                  <dd>{messages.workModels[selected.row.workModel]}</dd>
                </div>
                <div>
                  <dt>{messages.columns.compensation}</dt>
                  <dd>{selected.row.compensation ?? "–"}</dd>
                </div>
                <div>
                  <dt>
                    <Icon name="clock" size={14} /> {messages.columns.posted}
                  </dt>
                  <dd>{selected.row.postedOn ? messages.day(selected.row.postedOn) : messages.noDate}</dd>
                </div>
                <div>
                  <dt>{messages.filters.department}</dt>
                  <dd>{selected.row.department ?? "–"}</dd>
                </div>
                <div>
                  <dt>{messages.filters.employmentType}</dt>
                  <dd>{selected.row.employmentType ?? "–"}</dd>
                </div>
                <div>
                  <dt>{messages.columns.source}</dt>
                  <dd>{selected.row.source}</dd>
                </div>
              </dl>
              <div class="pD-actions">
                {selected.row.url && (
                  <a class="p-button primary" href={selected.row.url} target="_blank" rel="noopener noreferrer">
                    {messages.openPosting} <Icon name="external" size={16} />
                  </a>
                )}
                <MarkButtons posting={selected} marking={p.marking} messages={messages} labelled />
              </div>
              {selected.mark?.kind === "applied" && selected.mark.appliedOn !== undefined && p.marking && (
                <label class="pD-applied">
                  {messages.marks.appliedOn}
                  <input
                    type="date"
                    value={selected.mark.appliedOn}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      if (isDay(value)) p.marking?.onAppliedOn(selected.row.id, value);
                    }}
                  />
                </label>
              )}
            </article>
          ) : (
            <p class="p-empty">Wähle links einen Job.</p>
          )}
        </section>
      </div>
      <Overlays {...p} />
    </div>
  );
}
