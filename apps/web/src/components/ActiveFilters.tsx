import { REGIONS, ROLE_PRESETS } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";
import { activeFilters, clearFilter, type ActiveFilter, type FilterOptions, type JobFilters } from "../job-filters.js";

/** How many filters narrow the list: each active filter, each chosen role and each selected source. */
export function activeFilterCount(filters: JobFilters): number {
  return activeFilters(filters).filter((filter) => filter !== "sources").length + filters.roles.length + filters.sources.length;
}

interface ActiveFiltersProps {
  filters: JobFilters;
  options: FilterOptions;
  messages: Messages;
  onChange: (filters: JobFilters) => void;
}

/** The active filters as chips under the top bar, each removing itself; nothing while no filter narrows the list. */
export function ActiveFilters({ filters, options, messages, onChange }: ActiveFiltersProps) {
  const text = messages.filters;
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
      case "company":
        return `${text.company}: ${filters.company.trim()}`;
      case "department":
        return `${text.department}: ${filters.department}`;
      case "employmentType":
        return `${text.employmentType}: ${filters.employmentType}`;
      case "maxAgeDays":
        return `${text.age}: ${text.lastDays(filters.maxAgeDays)}`;
      case "salaryGiven":
        return text.salaryGiven;
      case "sources":
        return "";
    }
  };
  // Each selected source is a chip of its own, so that one click removes only that source.
  const sourceChips = filters.sources.map((id) => ({
    key: `source:${id}`,
    label: `${text.source}: ${options.sources.find((source) => source.id === id)?.label ?? id}`,
    remove: () => onChange({ ...filters, sources: filters.sources.filter((source) => source !== id) }),
  }));
  const chips = [
    ...activeFilters(filters).flatMap((filter) =>
      filter === "sources" ? sourceChips : [{ key: filter, label: describe(filter), remove: () => onChange(clearFilter(filters, filter)) }],
    ),
    ...ROLE_PRESETS.filter(({ id }) => filters.roles.includes(id)).map((preset) => ({
      key: `role:${preset.id}`,
      label: `${text.roles}: ${messages.roleLabel(preset)}`,
      remove: () => onChange({ ...filters, roles: filters.roles.filter((role) => role !== preset.id) }),
    })),
  ];
  if (chips.length === 0) return null;
  return (
    <ul class="active-filters" aria-label={text.active}>
      {chips.map(({ key, label, remove }) => (
        <li key={key}>
          <button type="button" class="chip removable" aria-label={text.clear(label)} onClick={remove}>
            {label}
            <span aria-hidden="true"> ×</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
