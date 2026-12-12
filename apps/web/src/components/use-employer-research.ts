import type { EmployerAssessment } from "@job-radar/core";
import { useCallback, useState } from "preact/hooks";

/** The research results of this visit by company (a `companyIdentity`): shared by the research panel and the risk breakdown, for every posting of the company. */
export interface EmployerResearchResults {
  byCompany: Readonly<Record<string, EmployerAssessment>>;
  /** Keeps a finished research; a newer one of the same company replaces the older. */
  put: (company: string, assessment: EmployerAssessment) => void;
  /** Keeps a result read from the research store, unless this visit already has one for the company: a research made meanwhile is newer. */
  seed: (company: string, assessment: EmployerAssessment) => void;
}

export function useEmployerResearchResults(): EmployerResearchResults {
  const [byCompany, setByCompany] = useState<Readonly<Record<string, EmployerAssessment>>>({});
  const put = useCallback((company: string, assessment: EmployerAssessment) => setByCompany((held) => ({ ...held, [company]: assessment })), []);
  const seed = useCallback((company: string, assessment: EmployerAssessment) => setByCompany((held) => (company in held ? held : { ...held, [company]: assessment })), []);
  return { byCompany, put, seed };
}
