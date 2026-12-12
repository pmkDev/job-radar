import { JobRadarError } from "./errors.js";
import type { ProfileMaster, ProfileVariant } from "./profile.js";

/**
 * Builds the query text of the lexical stage from one role variant and the master profile. A builder is a named,
 * tunable parameter: compare them on the golden dataset and pick one. Builders are deterministic and read only the
 * variant's goals (target role, skill weights, wished seniority) and the facts the variant points to; they take no
 * other text, and never use contact facts.
 */

export const QUERY_BUILDERS = ["target-role", "goals", "goals-and-facts"] as const;

export type QueryBuilderName = (typeof QUERY_BUILDERS)[number];

export const DEFAULT_QUERY_BUILDER: QueryBuilderName = "goals-and-facts";

export interface QueryInput {
  variant: ProfileVariant;
  /** The master profile the variant's `factIds` refer to; needed by the builders that use facts. */
  master?: ProfileMaster;
}

/** A skill weight of 1 to 5 repeats the skill that often, so that core skills weigh more in the query. */
function weightedSkills(variant: ProfileVariant): string[] {
  return variant.skillWeights.flatMap(({ skill, weight }) => Array.from({ length: Math.max(1, Math.round(weight)) }, () => skill));
}

function goalParts(variant: ProfileVariant): string[] {
  return [variant.targetRole, ...weightedSkills(variant), ...(variant.seniority ?? [])];
}

/** The text of the variant's facts, in the order of `factIds`: positions, skills, education and certifications. */
function factParts(variant: ProfileVariant, master: ProfileMaster): string[] {
  const facts = new Map<string, string[]>();
  for (const position of master.positions) facts.set(position.id, [position.title, position.summary ?? "", ...position.achievements]);
  for (const skill of master.skills) facts.set(skill.id, [skill.name]);
  for (const education of master.education) facts.set(education.id, [education.degree]);
  for (const certification of master.certifications) facts.set(certification.id, [certification.name]);
  // Languages and contact facts say nothing about what the job is; they are not part of any query.
  return variant.factIds.flatMap((id) => facts.get(id) ?? []);
}

const BUILDERS: Record<QueryBuilderName, (input: QueryInput) => string[]> = {
  "target-role": ({ variant }) => [variant.targetRole],
  goals: ({ variant }) => goalParts(variant),
  "goals-and-facts": ({ variant, master }) => {
    if (master === undefined) {
      throw new JobRadarError("INVALID_CONFIG", 'The query builder "goals-and-facts" needs the master profile (option bm25.master)');
    }
    return [...goalParts(variant), ...factParts(variant, master)];
  },
};

/** The query text of `name` for the variant. Throws `INVALID_CONFIG` for an unknown builder or a missing master profile. */
export function buildQuery(name: QueryBuilderName, input: QueryInput): string {
  const builder = (BUILDERS as Partial<Record<string, (input: QueryInput) => string[]>>)[name];
  if (builder === undefined) throw new JobRadarError("INVALID_CONFIG", `Unknown query builder "${name}"; use one of ${QUERY_BUILDERS.join(", ")}`);
  return builder(input).filter((part) => part.trim() !== "").join("\n");
}
