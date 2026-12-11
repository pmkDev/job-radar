import { type AiSetupProviderId, type AiSetupProviderSpec, type SourcePlugin } from "@job-radar/core";
import { useEffect, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import type { KeyTester } from "../key-tester.js";
import { reaches, type Reach } from "../radar.js";
import { noticeOf } from "../source-notices.js";
import type { AiKeyProvider, AiKeyTester } from "../ai-keys.js";
import { assistantResult, stageOf, startAssistant, stepAssistant, withoutUnreachableKeys, type AssistantEvent, type AssistantResult, type AssistantState } from "../setup-assistant.js";
import { SetupAiStep } from "./SetupAiStep.js";
import "./setup.css";

interface SetupAssistantProps {
  plugins: readonly SourcePlugin[];
  messages: Messages;
  /** The names of the keys already saved. */
  present: ReadonlySet<string>;
  /** The keys already saved by variable name; the test of one key needs the others of its source. Never shown. */
  keys: Readonly<Record<string, string>>;
  /** The sources that are on now, so that running the setup again keeps the choice. */
  chosen: ReadonlySet<string>;
  testKey: KeyTester;
  /** Adds the companies of a file to the list; throws for a file that cannot be imported. */
  onImportCompanies: (text: string) => { added: number; skipped: number };
  /** Called with the sources and keys the user chose; the owner stores them. */
  onFinish: (result: AssistantResult) => void;
  onCancel: () => void;
  /** Which sources the app's transport can call; the others are marked. */
  reach: Reach;
  /** The AI providers the assistant offers; without them it has no AI providers step. */
  aiProviders?: readonly AiSetupProviderSpec[] | undefined;
  /** Sends the test request of an AI key; without it a key counts as saved but untested. */
  testAiKey?: AiKeyTester | undefined;
  /** The providers whose key is written to the browser; the summary says so. */
  aiRemembered?: ReadonlySet<AiKeyProvider> | undefined;
  /** The task settings differ from the defaults, so a preset asks before it replaces them. */
  aiTasksChanged?: boolean | undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The AI providers line of the summary: what was chosen and how many tasks the preset left on and off, or that the step was skipped. */
function summaryAiLine(ai: Extract<AssistantState["flow"], { step: "summary" }>["ai"], messages: Messages): string {
  const text = messages.setup.assistant.ai;
  if (!ai) return text.summarySkipped;
  const names = messages.setup.dialog.ai.providers;
  // A provider the user skipped is not set up and does not belong in the list.
  const setUp = ai.providers.filter(({ key }) => key !== "skipped").map(({ id }) => names[id]);
  if (ai.keepTasks) return text.summaryKept(setUp);
  const off = ai.result.disabled.length;
  return text.summaryLine(setUp, messages.setup.dialog.aiTasks.presets[ai.preset], Object.keys(ai.result.settings).length - off, off);
}

/** Where the keys entered in the AI step end up: in the browser for the providers that are remembered, else for this visit only. No line when no key was entered. */
function summaryKeysLine(ai: NonNullable<Extract<AssistantState["flow"], { step: "summary" }>["ai"]>, remembered: ReadonlySet<AiKeyProvider>, messages: Messages): string | undefined {
  const names = messages.setup.dialog.ai.providers;
  const entered = (Object.keys(ai.keys) as AiSetupProviderId[]).map((id) => ({ name: names[id], stored: remembered.has(id) }));
  if (entered.length === 0) return undefined;
  return messages.setup.assistant.ai.summaryKeys(
    entered.filter(({ stored }) => stored).map(({ name }) => name),
    entered.filter(({ stored }) => !stored).map(({ name }) => name),
  );
}

/** The guided setup: choose sources, one card per key (explanation, link, input, test, skip), optional company import, summary. */
export function SetupAssistant({ plugins, messages, present, keys, chosen, testKey, onImportCompanies, onFinish, onCancel, reach, aiProviders, testAiKey, aiRemembered = new Set(), aiTasksChanged = false }: SetupAssistantProps) {
  const text = messages.setup.assistant;
  const [state, setState] = useState<AssistantState>(() => startAssistant(withoutUnreachableKeys(plugins, reach), present, chosen, aiProviders));
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const send = (event: AssistantEvent) => {
    setProblem(undefined);
    setState((current) => stepAssistant(current, event));
  };

  const { flow } = state;
  // The test request runs when the flow waits for it; a result that arrives after the step changed is dropped.
  const testing = flow.step === "key" && flow.phase === "testing" ? flow : undefined;
  useEffect(() => {
    if (!testing) return;
    const { credential } = testing;
    const plugin = plugins.find(({ id }) => id === credential.sourceId);
    if (!plugin) return send({ type: "test-result", result: "unverified" });
    let current = true;
    const others: Record<string, string> = {};
    for (const { id, envVar } of plugin.credentials) {
      const value = testing.progress.entered[envVar] ?? keys[envVar];
      if (value && id !== credential.id) others[id] = value;
    }
    testKey(plugin, credential.id, testing.value ?? "", others).then(
      ({ result, message }) => current && send({ type: "test-result", result, ...(message === undefined ? {} : { message }) }),
      () => current && send({ type: "test-result", result: "failed", message: text.testFailedUnknown }),
    );
    return () => {
      current = false;
    };
  }, [testing?.credential.envVar, testing?.value, testing?.phase === "testing"]);

  // The same for the key of an AI provider; the key is tested as the provider will use it, and never shown.
  const aiTesting = flow.step === "ai" && flow.phase === "testing" ? flow : undefined;
  useEffect(() => {
    if (!aiTesting?.current) return;
    const provider = aiTesting.current.id;
    if (!testAiKey) return send({ type: "test-result", result: "unverified" });
    let current = true;
    testAiKey(provider, aiTesting.value ?? "").then(
      (outcome) =>
        current &&
        send(
          outcome.result === "working"
            ? { type: "test-result", result: "works" }
            : { type: "test-result", result: "failed", message: messages.setup.dialog.ai.testFailed[outcome.reason] },
        ),
      () => current && send({ type: "test-result", result: "failed", message: text.testFailedUnknown }),
    );
    return () => {
      current = false;
    };
  }, [aiTesting?.current?.id, aiTesting?.value, aiTesting !== undefined]);

  const importFile = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    file.text().then(
      (content) => {
        try {
          const { added, skipped } = onImportCompanies(content);
          send({ type: "import-companies", added, skipped });
        } catch (error) {
          setProblem(text.companiesFailed(messageOf(error)));
        }
      },
      () => setProblem(text.companiesFailed(messages.companies.fileUnreadable)),
    );
  };

  const submitKey = (event: Event) => {
    event.preventDefault();
    const value = draft;
    setDraft("");
    send({ type: "key", value });
  };

  const stage = stageOf(state);
  const result = assistantResult(state);
  return (
    <section class="setup" aria-label={text.title}>
      <div class="setup-banner">
        <span class="setup-badge">{text.badge}</span>
        {stage !== "summary" && (
          <button type="button" class="plain" onClick={onCancel}>
            {text.cancel}
          </button>
        )}
      </div>
      <h2>{text.title}</h2>
      <p>{text.intro}</p>
      <p class="muted">{text.moveHint}</p>
      {problem !== undefined && (
        <p class="problem" role="alert">
          {problem}
        </p>
      )}

      {flow.step === "sources" && (
        <div>
          <h3>{text.sourcesTitle}</h3>
          <p>{text.sourcesHint}</p>
          {flow.message !== undefined && (
            <p class="problem" role="alert">
              {text.chooseOne}
            </p>
          )}
          <ul class="setup-sources">
            {flow.sources.map((source) => {
              const plugin = plugins.find(({ id }) => id === source.id);
              const notice = noticeOf(source.id);
              return (
                <li key={source.id}>
                  <label>
                    <input type="checkbox" checked={source.selected} onChange={() => send({ type: "toggle", id: source.id })} /> {source.label}
                    {source.official ? "" : ` (${text.unofficial})`}
                  </label>
                  {plugin && !reaches(plugin, reach) && <span class="muted"> {text.notInBrowser}</span>}
                  {notice && <span class="muted notice"> {messages.sourceNotices[notice]}</span>}
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={() => send({ type: "confirm-sources" })}>
            {text.next}
          </button>
        </div>
      )}

      {flow.step === "key" && (
        <form class="setup-key" onSubmit={submitKey}>
          <h3>
            {flow.credential.sourceLabel}: {flow.credential.label}
            {flow.credential.required ? "" : ` (${text.keyOptional})`}
          </h3>
          <p>{flow.credential.hint}</p>
          <p>
            <a href={flow.credential.howToGetUrl} target="_blank" rel="noreferrer noopener">
              {text.howToGet}
            </a>
          </p>
          {flow.credential.alreadySet && <p class="muted">{text.alreadySet}</p>}
          {flow.phase === "testing" && <p role="status">{text.testing}</p>}
          {flow.phase === "failed" && (
            <p class="problem" role="alert">
              {text.testFailed(flow.message ?? "")}
            </p>
          )}
          {flow.phase === "input" && (
            <>
              <label>
                {flow.credential.label}
                <input type="password" autocomplete="off" spellcheck={false} value={draft} onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)} />
              </label>
              <button type="submit">{text.test}</button>
              <button
                type="button"
                onClick={() => {
                  // What was typed belongs to this source: skipping drops it instead of carrying it to the next key.
                  setDraft("");
                  send({ type: "key", value: "" });
                }}
              >
                {flow.credential.alreadySet ? text.skipKeep : text.skip}
              </button>
            </>
          )}
          {flow.phase === "failed" && (
            <>
              <button type="button" onClick={() => send({ type: "retry" })}>
                {text.retry}
              </button>
              <button type="button" onClick={() => send({ type: "keep" })}>
                {text.keepAnyway}
              </button>
              <button type="button" onClick={() => send({ type: "skip" })}>
                {flow.credential.alreadySet ? text.skipKeep : text.skip}
              </button>
            </>
          )}
        </form>
      )}

      {flow.step === "ai" && <SetupAiStep flow={flow} messages={messages} send={send} tasksChanged={aiTasksChanged} />}

      {stage === "companies" && (
        <div>
          <h3>{text.companiesTitle}</h3>
          <p>{text.companiesHint}</p>
          <label class="file-button">
            {text.companiesImport}
            <input type="file" accept="application/json,.json" onChange={importFile} />
          </label>{" "}
          <button type="button" onClick={() => send({ type: "skip-companies" })}>
            {text.companiesSkip}
          </button>
        </div>
      )}

      {stage === "summary" && flow.step === "summary" && (
        <div>
          <h3>{text.summaryTitle}</h3>
          <ul class="setup-summary">
            <li>{text.sourcesLine(flow.selected.map((id) => plugins.find((plugin) => plugin.id === id)?.label ?? id))}</li>
            {flow.outcomes.map((outcome) => (
              <li key={outcome.envVar}>{text.keyResult(outcome)}</li>
            ))}
            {aiProviders && <li>{summaryAiLine(flow.ai, messages)}</li>}
            {flow.ai && summaryKeysLine(flow.ai, aiRemembered, messages) !== undefined && <li>{summaryKeysLine(flow.ai, aiRemembered, messages)}</li>}
            <li>{text.companiesResult(state.imported)}</li>
          </ul>
          <button type="button" onClick={() => result && onFinish(result)}>
            {text.done}
          </button>
        </div>
      )}

    </section>
  );
}
