import { BROWSER_MODEL } from "@job-radar/core";
import { useEffect, useState } from "preact/hooks";
import type { BrowserModel } from "../browser-embedder.js";
import type { Messages } from "../i18n/en.js";

interface BrowserModelPanelProps {
  messages: Messages;
  model: BrowserModel;
}

/** Megabytes with a decimal, in the language of the page. */
function megabytes(bytes: number, messages: Messages): string {
  return `${new Intl.NumberFormat(messages.locale, { maximumFractionDigits: 1 }).format(bytes / 1_000_000)} MB`;
}

/**
 * The state of the model that runs in the browser: not downloaded, the progress of the download, starting, ready, or the
 * reason the download failed, with a button to start it or to try again. A failure stays visible; nothing switches to
 * another provider.
 */
export function BrowserModelPanel({ messages, model }: BrowserModelPanelProps) {
  const text = messages.setup.dialog.aiTasks.browserModel;
  const [state, setState] = useState(model.state());
  useEffect(() => {
    setState(model.state());
    return model.subscribe(() => setState(model.state()));
  }, [model]);
  const host = new URL(BROWSER_MODEL.host).host;
  const start = () => void model.load().catch(() => undefined);
  return (
    <div class="browser-model" data-state={state.status}>
      <p class="setting-hint">
        <strong>{text.title}.</strong> {text.hint(host)}
      </p>
      {state.status === "downloading" && (
        <p role="status" aria-live="polite">
          <progress aria-label={text.progressLabel} max={state.totalBytes || 1} value={state.loadedBytes} />{" "}
          {text.downloading(megabytes(state.loadedBytes, messages), megabytes(state.totalBytes, messages))}
        </p>
      )}
      {state.status === "starting" && (
        <p role="status" aria-live="polite">
          {text.starting}
        </p>
      )}
      {state.status === "ready" && (
        <p role="status" aria-live="polite">
          {text.ready}
        </p>
      )}
      {state.status === "failed" && (
        <p class="notice" role="alert">
          {text.failed(state.error.message)}
        </p>
      )}
      {(state.status === "idle" || state.status === "failed") && (
        <button type="button" onClick={start} data-action="download-model">
          {state.status === "failed" ? text.retry : text.download}
        </button>
      )}
    </div>
  );
}
