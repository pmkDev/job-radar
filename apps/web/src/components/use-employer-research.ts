import type { EmployerAssessment } from "@job-radar/core";
import { useCallback, useState } from "preact/hooks";

/** The research results of this visit by company (an `openPositionsKey`): shared by the research panel and the risk breakdown, for every posting of the company. */
export interface EmployerResearchResults {
  byCompany: Readonly<Record<string, EmployerAssessment>>;
  /** Keeps a finished research; a newer one of the same company replaces the older. */
  put: (company: string, assessment: EmployerAssessment) => void;
}

export function useEmployerResearchResults(): EmployerResearchResults {
  const [byCompany, setByCompany] = useState<Readonly<Record<string, EmployerAssessment>>>({});
  const put = useCallback((company: string, assessment: EmployerAssessment) => setByCompany((held) => ({ ...held, [company]: assessment })), []);
  return { byCompany, put };
}
