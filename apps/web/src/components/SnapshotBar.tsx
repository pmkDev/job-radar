import { useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { parseSnapshot, type Snapshot } from "../snapshot.js";

interface SnapshotBarProps {
  messages: Messages;
  /** The snapshot on screen, if any. */
  snapshot: Snapshot | undefined;
  onOpen: (snapshot: Snapshot) => void;
  /** Asks for full access in the installed desktop app; shown as a button only where the app can still ask. */
  requestLiveAccess?: (() => Promise<boolean>) | undefined;
  /** Called once full access was granted, so that the app switches to live queries. */
  onLiveAccess?: () => void;
  /** Whether the person refused the installed desktop app full access. */
  liveDenied?: boolean;
  /** The clock for the snapshot's age; defaults to `Date.now`. */
  now?: () => number;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Opens a snapshot file the CLI wrote, says how old the one on screen is and, in the installed app, offers live queries. */
export function SnapshotBar({ messages, snapshot, onOpen, requestLiveAccess, onLiveAccess, liveDenied = false, now = Date.now }: SnapshotBarProps) {
  const text = messages.runtime;
  // A problem keeps how to word itself, so that it follows a language switch.
  const [problem, setProblem] = useState<((texts: Messages) => string) | undefined>();
  const [asking, setAsking] = useState(false);
  const open = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    // Cleared, so that choosing the same file again (the CLI rewrote it, or it failed) reads it again.
    input.value = "";
    if (!file) return;
    file.text().then(
      (content) => {
        try {
          onOpen(parseSnapshot(content));
          setProblem(undefined);
        } catch (error) {
          const message = messageOf(error);
          setProblem(() => (texts: Messages) => texts.runtime.snapshotUnreadable(message));
        }
      },
      () => setProblem(() => (texts: Messages) => texts.runtime.snapshotUnreadable(texts.companies.fileUnreadable)),
    );
  };
  const ask = () => {
    if (!requestLiveAccess) return;
    setAsking(true);
    requestLiveAccess().then(
      (granted) => {
        setAsking(false);
        if (granted) onLiveAccess?.();
      },
      () => setAsking(false),
    );
  };
  return (
    <section class="snapshot-bar" aria-label={text.snapshotTitle}>
      <p>{snapshot ? text.snapshotTaken(Math.max(0, now() - Date.parse(snapshot.fetchedAt))) : text.snapshotHint}</p>
      <label>
        {text.snapshotOpen} <input type="file" accept="application/json,.json" onChange={open} />
      </label>
      {problem && (
        <p class="problem" role="alert">
          {problem(messages)}
        </p>
      )}
      {requestLiveAccess && (
        <p>
          <button type="button" onClick={ask} disabled={asking}>
            {text.allowLive}
          </button>{" "}
          <small class="muted">{text.allowLiveHint}</small>
        </p>
      )}
      {liveDenied && <p class="muted">{text.liveDenied}</p>}
    </section>
  );
}
