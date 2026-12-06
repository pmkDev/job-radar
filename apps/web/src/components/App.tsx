import { useCallback, useEffect, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import type { RadarView } from "../radar.js";
import { JobTable } from "./JobTable.js";
import { SourceStatusList } from "./SourceStatusList.js";

type Phase = { name: "loading"; view?: RadarView } | { name: "ready"; view: RadarView } | { name: "failed"; message: string };

interface AppProps {
  /** Loads what the radar shows; called on start and on every refresh. */
  load: () => Promise<RadarView>;
  messages: Messages;
}

/** The radar: a refresh button, the status of every source and the job table. */
export function App({ load, messages }: AppProps) {
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const refresh = useCallback(() => {
    setPhase((current) => ({ name: "loading", ...("view" in current ? { view: current.view } : {}) }));
    load().then(
      (view) => setPhase({ name: "ready", view }),
      (error: unknown) => setPhase({ name: "failed", message: error instanceof Error ? error.message : String(error) }),
    );
  }, [load]);
  useEffect(refresh, [refresh]);

  const view = "view" in phase ? phase.view : undefined;
  return (
    <main class="radar">
      <header class="top">
        <h1>{messages.appTitle}</h1>
        <p class="summary" role="status">
          {phase.name === "loading" && messages.loading}
          {phase.name === "failed" && messages.loadFailed(phase.message)}
          {phase.name === "ready" && messages.jobCount(phase.view.rows.length)}
        </p>
        <button type="button" onClick={refresh} disabled={phase.name === "loading"}>
          {messages.refresh}
        </button>
      </header>
      {view && <SourceStatusList sources={view.sources} messages={messages} />}
      {view && <JobTable rows={view.rows} messages={messages} />}
    </main>
  );
}
