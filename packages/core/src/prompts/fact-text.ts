import type { ProfileMaster } from "../profile.js";

/**
 * One line of text for each fact of the master profile that says what a person did or knows (positions, skills, education,
 * certifications), by fact id. Contact details and languages are not part of it: the former say nothing about the job.
 */
export function factTexts(master: ProfileMaster): Map<string, string> {
  const facts = new Map<string, string>();
  for (const p of master.positions) facts.set(p.id, `position ${p.title}, ${p.company}, ${p.start} to ${p.end ?? "now"}${p.summary ? `. ${p.summary}` : ""}${p.achievements.length > 0 ? `. ${p.achievements.join("; ")}` : ""}`);
  for (const s of master.skills) facts.set(s.id, `skill ${s.name}${s.years === undefined ? "" : `, ${s.years} years`}${s.lastUsedYear === undefined ? "" : `, last used ${s.lastUsedYear}`}`);
  for (const e of master.education) facts.set(e.id, `education ${e.degree}, ${e.institution}`);
  for (const c of master.certifications) facts.set(c.id, `certification ${c.name}`);
  return facts;
}
