/**
 * PROTOTYPE (throwaway, see ProfileEditorPrototype.tsx): the in-memory editing model the three variants of the profile
 * editor share. Nothing here is saved; the question is what the editor should look like, not how it stores.
 */
import { PROFILE_SCHEMA_VERSION, type Profile, type ProfileVariant } from "@job-radar/core";
import type { FactList } from "../../profile-import.js";
import type { FactRecord } from "../../profile-session.js";

export type { FactList, FactRecord };

export const LIST_LABELS: Record<FactList, string> = {
  positions: "Experience",
  skills: "Skills",
  languages: "Languages",
  education: "Education",
  certifications: "Certifications",
  contact: "Contact",
};

export const SINGULAR: Record<FactList, string> = {
  positions: "position",
  skills: "skill",
  languages: "language",
  education: "degree",
  certifications: "certification",
  contact: "contact detail",
};

/** The editable fields of each kind of fact, in the order the forms show them. */
export const FACT_FIELDS: Record<FactList, readonly { key: string; label: string; input: "text" | "number" | "lines" | "level" | "contact-kind" | "month" }[]> = {
  positions: [
    { key: "title", label: "Title", input: "text" },
    { key: "company", label: "Company", input: "text" },
    { key: "start", label: "Start", input: "month" },
    { key: "end", label: "End", input: "month" },
    { key: "summary", label: "Summary", input: "text" },
    { key: "achievements", label: "Achievements (one per line)", input: "lines" },
  ],
  skills: [
    { key: "name", label: "Skill", input: "text" },
    { key: "years", label: "Years", input: "number" },
    { key: "lastUsedYear", label: "Last used", input: "number" },
  ],
  languages: [
    { key: "name", label: "Language", input: "text" },
    { key: "level", label: "Level", input: "level" },
  ],
  education: [
    { key: "degree", label: "Degree", input: "text" },
    { key: "institution", label: "Institution", input: "text" },
    { key: "year", label: "Year", input: "number" },
  ],
  certifications: [
    { key: "name", label: "Certification", input: "text" },
    { key: "year", label: "Year", input: "number" },
  ],
  contact: [
    { key: "kind", label: "Kind", input: "contact-kind" },
    { key: "value", label: "Value", input: "text" },
  ],
};

export const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2", "native"] as const;

/** One line that names a fact, for lists and tables. */
export function factTitle(list: FactList, fact: FactRecord): string {
  const text = (key: string) => (typeof fact[key] === "string" ? (fact[key] as string) : "");
  switch (list) {
    case "positions":
      return `${text("title")} · ${text("company")}`;
    case "education":
      return `${text("degree")} · ${text("institution")}`;
    case "contact":
      return text("value");
    default:
      return text("name");
  }
}

/** The second line of a fact: dates, levels, years. */
export function factDetail(list: FactList, fact: FactRecord): string {
  const value = (key: string) => fact[key];
  switch (list) {
    case "positions":
      return `${String(value("start") ?? "")} – ${String(value("end") ?? "today")}`;
    case "skills":
      return [value("years") !== undefined ? `${String(value("years"))} yrs` : "", value("lastUsedYear") !== undefined ? `last ${String(value("lastUsedYear"))}` : ""].filter(Boolean).join(", ");
    case "languages":
      return String(value("level") ?? "");
    case "contact":
      return String(value("kind") ?? "");
    default:
      return value("year") !== undefined ? String(value("year")) : "";
  }
}

export interface Editor {
  profile: Profile;
  facts: (list: FactList) => FactRecord[];
  updateFact: (list: FactList, id: string, key: string, value: unknown) => void;
  confirmFact: (list: FactList, id: string) => void;
  addFact: (list: FactList) => string;
  removeFact: (list: FactList, id: string) => void;
  updateVariant: (id: string, change: (variant: ProfileVariant) => ProfileVariant) => void;
  addVariant: () => string;
  removeVariant: (id: string) => void;
  toggleFactInVariant: (variantId: string, factId: string) => void;
  setSkillWeight: (variantId: string, skill: string, weight: number | undefined) => void;
  /** The number of edits since the page was opened, so the variants can show "unsaved". */
  edits: number;
}

const EMPTY: Record<FactList, () => Omit<FactRecord, "id">> = {
  positions: () => ({ title: "", company: "", start: "", achievements: [] }),
  skills: () => ({ name: "" }),
  languages: () => ({ name: "", level: "B2" }),
  education: () => ({ degree: "", institution: "" }),
  certifications: () => ({ name: "" }),
  contact: () => ({ kind: "link", value: "" }),
};

let counter = 0;
const freshId = (prefix: string) => `${prefix}-new-${(counter += 1)}`;

/** Builds the editor's operations around a profile and the setter that replaces it. */
export function editorOf(profile: Profile, edits: number, set: (change: (profile: Profile) => Profile) => void): Editor {
  const facts = (list: FactList) => profile.master[list] as unknown as FactRecord[];
  const mapList = (list: FactList, change: (facts: FactRecord[]) => FactRecord[]) =>
    set((current) => ({ ...current, master: { ...current.master, [list]: change(current.master[list] as unknown as FactRecord[]) } }));
  const mapVariants = (change: (variants: ProfileVariant[]) => ProfileVariant[]) => set((current) => ({ ...current, variants: change(current.variants) }));
  return {
    profile,
    edits,
    facts,
    updateFact: (list, id, key, value) =>
      mapList(list, (all) =>
        all.map((fact) => {
          if (fact.id !== id) return fact;
          const { [key]: _old, ...rest } = fact;
          return (value === undefined || value === "" ? rest : { ...rest, [key]: value }) as FactRecord;
        }),
      ),
    confirmFact: (list, id) =>
      mapList(list, (all) =>
        all.map((fact) => {
          if (fact.id !== id) return fact;
          const { uncertain: _uncertain, ...rest } = fact;
          return rest as FactRecord;
        }),
      ),
    addFact: (list) => {
      const id = freshId(list.slice(0, 3));
      mapList(list, (all) => [...all, { id, ...EMPTY[list]() } as FactRecord]);
      return id;
    },
    removeFact: (list, id) => {
      mapList(list, (all) => all.filter((fact) => fact.id !== id));
      mapVariants((variants) => variants.map((variant) => ({ ...variant, factIds: variant.factIds.filter((factId) => factId !== id) })));
    },
    updateVariant: (id, change) => mapVariants((variants) => variants.map((variant) => (variant.id === id ? change(variant) : variant))),
    addVariant: () => {
      const id = freshId("variant");
      mapVariants((variants) => [...variants, { id, label: "New direction", targetRole: "", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] }]);
      return id;
    },
    removeVariant: (id) => mapVariants((variants) => variants.filter((variant) => variant.id !== id)),
    toggleFactInVariant: (variantId, factId) =>
      mapVariants((variants) =>
        variants.map((variant) =>
          variant.id !== variantId ? variant : { ...variant, factIds: variant.factIds.includes(factId) ? variant.factIds.filter((id) => id !== factId) : [...variant.factIds, factId] },
        ),
      ),
    setSkillWeight: (variantId, skill, weight) =>
      mapVariants((variants) =>
        variants.map((variant) => {
          if (variant.id !== variantId) return variant;
          const others = variant.skillWeights.filter((entry) => entry.skill !== skill);
          return { ...variant, skillWeights: weight === undefined ? others : [...others, { skill, weight }] };
        }),
      ),
  };
}

/** An invented profile for when the browser holds none. No real person; placeholder values only. */
export const SAMPLE_PROFILE: Profile = {
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "prototype-sample",
  profileVersion: 3,
  master: {
    positions: [
      {
        id: "pos-1",
        title: "Senior Software Engineer",
        company: "Example Logistics GmbH",
        start: "2021-04",
        summary: "Platform team for the routing services.",
        achievements: ["Moved 40 services to a shared deployment pipeline", "Cut p95 latency of the route API by a third"],
      },
      {
        id: "pos-2",
        title: "Software Engineer",
        company: "Sample Retail AG",
        start: "2017-09",
        end: "2021-03",
        achievements: ["Built the order history service", "Mentored two working students"],
      },
      { id: "pos-3", title: "Working Student", company: "Placeholder Labs", start: "2015-10", end: "2017-08", achievements: ["Internal tooling in Python"], uncertain: true },
    ],
    skills: [
      { id: "sk-1", name: "TypeScript", years: 6, lastUsedYear: 2026 },
      { id: "sk-2", name: "Kubernetes", years: 4, lastUsedYear: 2026 },
      { id: "sk-3", name: "PostgreSQL", years: 7, lastUsedYear: 2026 },
      { id: "sk-4", name: "Go", years: 2, lastUsedYear: 2025 },
      { id: "sk-5", name: "Terraform", years: 3, lastUsedYear: 2026 },
      { id: "sk-6", name: "Team leadership", years: 2, uncertain: true },
      { id: "sk-7", name: "Python", years: 3, lastUsedYear: 2019 },
    ],
    languages: [
      { id: "lang-1", name: "German", level: "native" },
      { id: "lang-2", name: "English", level: "C1" },
      { id: "lang-3", name: "Spanish", level: "A2" },
    ],
    education: [{ id: "edu-1", degree: "B.Sc. Computer Science", institution: "Example University of Applied Sciences", year: 2017 }],
    certifications: [{ id: "cert-1", name: "Certified Kubernetes Administrator", year: 2023 }],
    contact: [
      { id: "con-1", kind: "name", value: "Alex Example" },
      { id: "con-2", kind: "email", value: "alex@example.com" },
      { id: "con-3", kind: "location", value: "Example City" },
    ],
  },
  variants: [
    {
      id: "variant-platform",
      label: "Platform engineering",
      targetRole: "Senior Platform Engineer",
      rolePresets: ["platform-devops"],
      skillWeights: [
        { skill: "Kubernetes", weight: 5 },
        { skill: "Terraform", weight: 4 },
        { skill: "Go", weight: 3 },
      ],
      conditions: { regions: ["dach-or-remote"], workModels: ["remote", "hybrid"], languagesOfWork: ["de", "en"] },
      seniority: ["senior"],
      factIds: ["pos-1", "pos-2", "sk-2", "sk-4", "sk-5", "cert-1", "lang-1", "lang-2"],
    },
    {
      id: "variant-lead",
      label: "Engineering lead",
      targetRole: "Engineering Manager",
      rolePresets: ["engineering-management"],
      skillWeights: [
        { skill: "Team leadership", weight: 5 },
        { skill: "TypeScript", weight: 3 },
      ],
      conditions: { regions: ["germany"], workModels: ["hybrid"], employmentTypes: ["full-time"] },
      seniority: ["lead"],
      factIds: ["pos-1", "pos-2", "sk-1", "sk-6", "lang-1", "lang-2", "edu-1"],
    },
  ],
};
