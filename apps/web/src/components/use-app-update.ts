import { useEffect, useState } from "preact/hooks";
import type { AppUpdate } from "../service-worker-update.js";

/** Whether a new version of the app waits for the user; follows the update as it changes. */
export function useAppUpdate(update: AppUpdate | undefined): boolean {
  const [ready, setReady] = useState(() => update?.ready() ?? false);
  useEffect(() => {
    if (!update) return undefined;
    const sync = () => setReady(update.ready());
    sync();
    return update.subscribe(sync);
  }, [update]);
  return ready;
}
