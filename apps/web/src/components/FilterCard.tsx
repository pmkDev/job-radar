import { useId } from "preact/hooks";
import { REGIONS, ROLE_PRESETS, WORK_MODELS } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import { AGE_WINDOWS, type FilterOptions, type JobFilters } from "../job-filters.js";
import type { JobRow } from "../radar.js";
import type { BoardSearchControls } from "./BoardSearchStatus.js";
import { CompanyField } from "./CompanyField.js";

/** The dropdown value while the sidebar selection holds several sources; it cannot be chosen. */
const SEVERAL = "\u0000several";

interface FilterCardProps {
  /** The id of the card, for the button that opens it. */
  id: string;
  filters: JobFilters;
  options: FilterOptions;
  /** The loaded jobs, for the company suggestions. */
  rows: readonly JobRow[];
  messages: Messages;
  /** The search of the job boards for a company the loaded jobs do not know; without it the company field only knows the loaded jobs. */
  boards?: BoardSearchControls | undefined;
  onChange: (filters: JobFilters) => void;
  onReset: () => void;
}

/** The card the filter icon opens: the company search, the role chips, then the detailed filters; every change hands the new filters to `onChange`. The text filter is the search field in the top bar. */
export function FilterCard({ id, filters, options, rows, messages, boards, onChange, onReset }: FilterCardProps) {
  const text = messages.filters;
  const ageHintId = useId();
  const change = (patch: Partial<JobFilters>) => onChange({ ...filters, ...patch });
  const toggleRole = (roleId: string) =>
    change({ roles: filters.roles.includes(roleId) ? filters.roles.filter((role) => role !== roleId) : [...filters.roles, roleId] });
  return (
    <section id={id} class="filters filter-card" aria-label={text.label}>
      <CompanyField company={filters.company} rows={rows} messages={messages} boards={boards} onChange={(company) => change({ company })} />
      <div class="chips" role="group" aria-label={text.roles}>
        {ROLE_PRESETS.map((preset) => (
          <button
            type="button"
            class="chip"
            key={preset.id}
            aria-pressed={filters.roles.includes(preset.id)}
            onClick={() => toggleRole(preset.id)}
          >
            {messages.roleLabel(preset)}
          </button>
        ))}
      </div>
      <div class="controls">
        <label>
          {text.region}
          <select value={filters.region} onChange={(event) => change({ region: event.currentTarget.value })}>
            <option value="">{text.anyRegion}</option>
            {REGIONS.map((region) => (
              <option value={region.id} key={region.id}>
                {messages.regionLabel(region)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text.workModel}
          <select
            value={filters.workModel}
            onChange={(event) => {
              const model = WORK_MODELS.find((candidate) => candidate === event.currentTarget.value);
              change({ workModel: model ?? "" });
            }}
          >
            <option value="">{text.anyWorkModel}</option>
            {WORK_MODELS.map((model) => (
              <option value={model} key={model}>
                {messages.workModels[model]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text.department}
          <select value={filters.department} onChange={(event) => change({ department: event.currentTarget.value })}>
            <option value="">{text.anyDepartment}</option>
            {options.departments.map((department) => (
              <option value={department} key={department}>
                {department}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text.employmentType}
          <select value={filters.employmentType} onChange={(event) => change({ employmentType: event.currentTarget.value })}>
            <option value="">{text.anyEmploymentType}</option>
            {options.employmentTypes.map((type) => (
              <option value={type} key={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
        <div class="field">
          <label>
            {text.age}
            <select aria-describedby={ageHintId} value={String(filters.maxAgeDays)} onChange={(event) => change({ maxAgeDays: Number(event.currentTarget.value) })}>
              <option value="0">{text.anyAge}</option>
              {AGE_WINDOWS.map((days) => (
                <option value={String(days)} key={days}>
                  {text.lastDays(days)}
                </option>
              ))}
            </select>
          </label>
          <small id={ageHintId} class="hint">
            {text.ageHint}
          </small>
        </div>
        <label>
          {text.source}
          <select value={filters.sources.length === 1 ? (filters.sources[0] ?? "") : filters.sources.length > 1 ? SEVERAL : ""} onChange={(event) => change({ sources: event.currentTarget.value === "" ? [] : [event.currentTarget.value] })}>
            <option value="">{text.anySource}</option>
            {filters.sources.length > 1 && (
              <option value={SEVERAL} disabled>
                {text.severalSources(filters.sources.length)}
              </option>
            )}
            {options.sources.map(({ id, label }) => (
              <option value={id} key={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label class="check">
          <input type="checkbox" checked={filters.salaryGiven} onChange={(event) => change({ salaryGiven: event.currentTarget.checked })} />
          {text.salaryGiven}
        </label>
        <button type="button" class="plain" onClick={onReset}>
          {text.reset}
        </button>
      </div>
    </section>
  );
}
