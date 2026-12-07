import { useId } from "preact/hooks";
import { REGIONS, ROLE_PRESETS, WORK_MODELS } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import { activeFilters, AGE_WINDOWS, clearFilter, type ActiveFilter, type FilterOptions, type JobFilters } from "../job-filters.js";

interface FilterBarProps {
  filters: JobFilters;
  options: FilterOptions;
  messages: Messages;
  onChange: (filters: JobFilters) => void;
  onReset: () => void;
}

/** The controls that narrow the job list; every change hands the new filters to `onChange`. */
export function FilterBar({ filters, options, messages, onChange, onReset }: FilterBarProps) {
  const text = messages.filters;
  const ageHintId = useId();
  const change = (patch: Partial<JobFilters>) => onChange({ ...filters, ...patch });
  const toggleRole = (id: string) =>
    change({ roles: filters.roles.includes(id) ? filters.roles.filter((role) => role !== id) : [...filters.roles, id] });
  const describe = (filter: ActiveFilter): string => {
    switch (filter) {
      case "region": {
        const region = REGIONS.find(({ id }) => id === filters.region);
        return `${text.region}: ${region ? messages.regionLabel(region) : filters.region}`;
      }
      case "workModel":
        return `${text.workModel}: ${filters.workModel === "" ? "" : messages.workModels[filters.workModel]}`;
      case "text":
        return `${text.text}: ${filters.text.trim()}`;
      case "department":
        return `${text.department}: ${filters.department}`;
      case "employmentType":
        return `${text.employmentType}: ${filters.employmentType}`;
      case "maxAgeDays":
        return `${text.age}: ${text.lastDays(filters.maxAgeDays)}`;
      case "salaryGiven":
        return text.salaryGiven;
      case "source":
        return `${text.source}: ${options.sources.find(({ id }) => id === filters.source)?.label ?? filters.source}`;
    }
  };
  const active = activeFilters(filters);
  return (
    <section class="filters" aria-label={text.label}>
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
          {text.text}
          <input type="search" value={filters.text} onInput={(event) => change({ text: event.currentTarget.value })} />
        </label>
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
          <select value={filters.source} onChange={(event) => change({ source: event.currentTarget.value })}>
            <option value="">{text.anySource}</option>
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
      {active.length > 0 && (
        <ul class="active-filters" aria-label={text.active}>
          {active.map((filter) => (
            <li key={filter}>
              <button type="button" class="chip removable" aria-label={text.clear(describe(filter))} onClick={() => onChange(clearFilter(filters, filter))}>
                {describe(filter)}
                <span aria-hidden="true"> ×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
