import { applicationsNewestFirst, type Application, type ApplicationStore } from "@job-radar/core";
import { useEffect, useRef, useState } from "preact/hooks";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type ApplicationLogState =
  | { name: "loading" }
  | { name: "failed"; message: string }
  | { name: "ready"; applications: readonly Application[]; saveProblem: string | undefined; change: (id: string, change: (current: Application) => Application) => Promise<boolean>; add: (application: Application) => Promise<boolean> };

/**
 * The applications of `store`, newest first, read when the log opens. A change goes to the store and, once it is
 * stored, to the list on screen: `change` resolves true when it was stored and false when it was refused (the reason is
 * kept in `saveProblem`, and a store that cannot take the change leaves the screen as it was). `add` stores a new
 * application the same way and resolves true once it is stored and in the list.
 */
export function useApplicationLog(store: ApplicationStore): ApplicationLogState {
  const [applications, setApplications] = useState<readonly Application[] | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  const [saveProblem, setSaveProblem] = useState<string | undefined>();
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    let current = true;
    setApplications(undefined);
    setFailure(undefined);
    store.list().then(
      (listed) => current && setApplications(applicationsNewestFirst(listed)),
      (error: unknown) => current && setFailure(messageOf(error)),
    );
    return () => {
      current = false;
    };
  }, [store]);
  if (failure !== undefined) return { name: "failed", message: failure };
  if (applications === undefined) return { name: "loading" };
  const change = (id: string, edit: (current: Application) => Application): Promise<boolean> => {
    const run = queue.current.then(async () => {
      try {
        const stored = await store.update(id, edit);
        if (stored) setApplications((now) => applicationsNewestFirst((now ?? []).map((application) => (application.id === id ? stored : application))));
        setSaveProblem(undefined);
        return stored !== undefined;
      } catch (error) {
        setSaveProblem(messageOf(error));
        return false;
      }
    });
    queue.current = run;
    return run;
  };
  const add = (application: Application): Promise<boolean> => {
    const run = queue.current.then(async () => {
      try {
        const stored = await store.create(application);
        setApplications((now) => applicationsNewestFirst([...(now ?? []).filter(({ id }) => id !== stored.id), stored]));
        setSaveProblem(undefined);
        return true;
      } catch (error) {
        setSaveProblem(messageOf(error));
        return false;
      }
    });
    queue.current = run;
    return run;
  };
  return { name: "ready", applications, saveProblem, change, add };
}
