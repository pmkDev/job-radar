import { REGIONS, ROLE_PRESETS, type ProfileVariant } from "@job-radar/core";
import type { JobFilters } from "./job-filters.js";

/**
 * The filters with region, work model and role presets taken from `variant`; every other filter stays as it is.
 * A wish with no matching filter (salary, hours, employment types, languages, a region or role preset the filters do
 * not know, or several work models where the filter holds one) is ignored. A variant without a usable region wish keeps the
 * current region filter (the default region stays); one without a single work model wish leaves that filter open.
 */
export function filtersForVariant(filters: JobFilters, variant: ProfileVariant): JobFilters {
  const { regions = [], workModels = [] } = variant.conditions;
  const [workModel] = workModels;
  return {
    ...filters,
    region: regions.find((id) => REGIONS.some((region) => region.id === id)) ?? filters.region,
    workModel: workModels.length === 1 && workModel !== undefined ? workModel : "",
    roles: ROLE_PRESETS.map(({ id }) => id).filter((id) => variant.rolePresets.includes(id)),
  };
}
