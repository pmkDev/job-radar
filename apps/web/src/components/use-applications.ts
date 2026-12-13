import { applicationFor, createApplicationWithCv, hasProgress, withAppliedOn, type Application, type ApplicationStore, type CvVersionStore } from "@job-radar/core";
import { useRef, useState } from "preact/hooks";
import { migrateAppliedMarks } from "../application-migration.js";
import type { TextLoader } from "../full-text.js";
import type { MarkStore } from "../marks-store.js";
import type { JobRow } from "../radar.js";
import { snapshotOf } from "../ratings.js";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** An applied posting whose mark the user removes while its application holds more than the date: the user decides what happens to it. */
interface Question {
  application: Application;
  /** Removes or changes the mark. */
  proceed: () => void;
}

/** What the application notices show; see `ApplicationNotices`. */
export interface ApplicationNoticeState {
  /** The title of a posting whose application was made without its text. */
  textMissing: string | undefined;
  /** Why an application could not be saved. */
  problem: string | undefined;
  /** What the migration of existing applied marks could not do; empty when nothing went wrong. */
  migrationProblems: string[];
  /** The application whose discarding the user is asked about. */
  question: Application | undefined;
  answer: (choice: "discard" | "keep" | "cancel") => void;
}

/** What the app does to the applications when the marks change. */
export interface Applications {
  /** The posting was marked applied: stores an application with the posting as the user saw it, loading its text unless `knownText` has it. */
  onApplied(row: JobRow, options: { variantId: string | undefined; day: string; knownText: string | undefined }): void;
  /**
   * The applied mark of the posting `id` goes away or changes to another. Calls `proceed` at once when there is no
   * application, or one that holds only the date (which is then removed with the mark); otherwise asks first, and
   * calls `proceed` after "discard" (the application is removed) or "keep".
   */
  onLeavingApplied(id: string, proceed: () => void): void;
  /**
   * Makes applications of the applied marks in `markStore` that have none; meant for the start. Runs in line with the
   * other writes, so that a posting marked applied right after the start never meets a half-made migration.
   */
  migrate(markStore: MarkStore): void;
  /** The day of application of the posting `id` changed. */
  onAppliedOn(id: string, day: string): void;
  notices: ApplicationNoticeState;
}

/**
 * The applications behind the applied mark, written through `store`. Without a store (the claude.ai artifact) every
 * method only lets the mark change. Writes and checks run one after another, so a quick apply-then-unmark never leaves an
 * application behind.
 */
export function useApplications(store: ApplicationStore | undefined, loadText: TextLoader | undefined, cvVersionStore?: CvVersionStore): Applications {
  const [textMissing, setTextMissing] = useState<string | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  const [migrationProblems, setMigrationProblems] = useState<string[]>([]);
  // Questions wait in line: a second one never replaces the one on screen.
  const [questions, setQuestions] = useState<Question[]>([]);
  const question = questions[0];
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = (work: () => Promise<void>) => {
    queue.current = queue.current.then(work).then(
      () => setProblem(undefined),
      (error: unknown) => setProblem(messageOf(error)),
    );
  };
  const text = async (id: string, known: string | undefined): Promise<string | undefined> => {
    if (known !== undefined) return known;
    if (!loadText) return undefined;
    try {
      return await loadText(id);
    } catch {
      return undefined;
    }
  };
  const answer = (choice: "discard" | "keep" | "cancel") => {
    const asked = question;
    setQuestions((current) => current.slice(1));
    if (!asked || choice === "cancel") return;
    if (choice === "keep") {
      asked.proceed();
      return;
    }
    enqueue(async () => {
      await store?.remove(asked.application.id);
      asked.proceed();
    });
  };
  return {
    onApplied(row, { variantId, day, knownText }) {
      if (!store) return;
      enqueue(async () => {
        const loaded = await text(row.id, knownText);
        // An application kept from an earlier time stays as it was; the notice follows what is stored.
        const created = applicationFor({ snapshot: snapshotOf(row, ""), text: loaded, variantId, appliedOn: day });
        // A CV saved before applying is linked now.
        let stored = cvVersionStore ? await createApplicationWithCv(store, cvVersionStore, created) : await store.create(created);
        // Marking applied again after "keep": the kept application takes the new day.
        if (stored.appliedOn !== day) stored = (await store.update(row.id, (current) => withAppliedOn(current, day))) ?? stored;
        setTextMissing(stored.textMissing ? row.title : undefined);
      });
    },
    onLeavingApplied(id, proceed) {
      if (!store) {
        proceed();
        return;
      }
      queue.current = queue.current.then(async () => {
        try {
          const application = await store.get(id);
          if (application === undefined) proceed();
          else if (hasProgress(application)) setQuestions((current) => [...current, { application, proceed }]);
          else {
            await store.remove(id);
            proceed();
          }
          setProblem(undefined);
        } catch (error) {
          // The mark stays: an application that cannot be checked must not be lost behind the user's back.
          setProblem(messageOf(error));
        }
      });
    },
    migrate(markStore) {
      if (!store) return;
      queue.current = queue.current.then(async () => {
        try {
          setMigrationProblems((await migrateAppliedMarks(markStore, store)).problems);
        } catch (error) {
          setMigrationProblems([messageOf(error)]);
        }
      });
    },
    onAppliedOn(id, day) {
      if (!store) return;
      enqueue(async () => void (await store.update(id, (current) => withAppliedOn(current, day))));
    },
    notices: { textMissing, problem, migrationProblems, question: question?.application, answer },
  };
}
