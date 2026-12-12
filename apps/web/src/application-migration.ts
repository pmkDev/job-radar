import { applicationFor, type ApplicationStore } from "@job-radar/core";
import type { MarkStore } from "./marks-store.js";
import { snapshotOf } from "./ratings.js";

/** What a migration did. */
export interface MigrationResult {
  /** How many applications it made. */
  created: number;
  /** One text per thing it could not do; empty when everything went through. */
  problems: string[];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Makes an application of every applied mark that has none yet, from the posting copy the mark keeps and the mark's
 * date. The text of the posting was never kept with the mark, so these applications say that it is missing. The marks
 * are only read. An application that exists for a posting stays as it is, so the migration can run on every start and
 * a second run makes nothing. What cannot be read (the marks as a whole, one stored application, one mark's posting) is
 * reported in `problems`, never overwritten and never fails the rest.
 */
export async function migrateAppliedMarks(markStore: MarkStore, applicationStore: ApplicationStore): Promise<MigrationResult> {
  let marks;
  try {
    marks = await markStore.load();
  } catch (error) {
    return { created: 0, problems: [messageOf(error)] };
  }
  let created = 0;
  const problems: string[] = [];
  for (const mark of marks.marks) {
    if (mark.kind !== "applied" || mark.appliedOn === undefined) continue;
    try {
      if ((await applicationStore.get(mark.id)) !== undefined) continue;
      await applicationStore.create(applicationFor({ snapshot: snapshotOf(mark.posting, ""), text: undefined, appliedOn: mark.appliedOn }));
      created += 1;
    } catch (error) {
      problems.push(`${mark.posting.title || mark.id} (${mark.id}): ${messageOf(error)}`);
    }
  }
  return { created, problems };
}
