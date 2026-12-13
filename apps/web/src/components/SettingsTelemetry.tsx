import { callQuality, costByMonthAndTask, qualityByTaskAndProvider, summarizeAiCalls, today, type AiCallRecord, type AiTaskId, type TelemetryStore } from "@job-radar/core";
import { useEffect, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { formatsFor } from "../i18n/formats.js";
import { SettingRow } from "./SettingRow.js";

interface SettingsTelemetryProps {
  messages: Messages;
  /** Where the records are kept, on this device. */
  store: TelemetryStore;
  /** Saves a file for the user; without it the export is not offered. */
  saveFile?: ((name: string, text: string) => void) | undefined;
  now: () => number;
}

type Loaded = { status: "loading" } | { status: "ready"; records: AiCallRecord[] } | { status: "failed"; message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The telemetry of the AI calls: the cost per month and task, the error rate and latency per task and provider, and an
 * export of all records as JSON. It reads the records of the local store and sends nothing anywhere; the figures are the
 * aggregates of the core. The records are read when the section opens.
 */
export function SettingsTelemetry({ messages, store, saveFile, now }: SettingsTelemetryProps) {
  const text = messages.setup.dialog.telemetry;
  const tasks = messages.setup.dialog.aiTasks;
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [notice, setNotice] = useState<{ kind: "info" | "problem"; text: string } | undefined>();
  const formats = formatsFor(messages.locale);

  useEffect(() => {
    let current = true;
    setLoaded({ status: "loading" });
    store.list().then(
      (records) => current && setLoaded({ status: "ready", records }),
      (error: unknown) => current && setLoaded({ status: "failed", message: messageOf(error) }),
    );
    return () => {
      current = false;
    };
  }, [store]);

  const taskName = (task: AiTaskId | undefined): string => (task === undefined ? text.noTask : tasks.tasks[task]);
  const providerName = (provider: string): string => (provider in tasks.providers ? tasks.providers[provider as keyof typeof tasks.providers] : provider);

  async function exportRecords(): Promise<void> {
    if (!saveFile) return;
    try {
      // The dataset is the section of the backup: the same schema version and fields, so that the file can be read back by the same checks.
      const dataset = await store.dataset();
      const name = `job-radar-telemetry-${today(now())}.json`;
      saveFile(name, `${JSON.stringify(dataset, null, 2)}\n`);
      setNotice({ kind: "info", text: text.exported(name, dataset.records.length) });
    } catch (error) {
      setNotice({ kind: "problem", text: text.exportFailed(messageOf(error)) });
    }
  }

  return (
    <>
      <p class="setting-hint">{text.intro}</p>
      <p class="setting-hint">{text.costNote}</p>
      {loaded.status === "loading" && (
        <p class="setting-hint" role="status">
          {text.loading}
        </p>
      )}
      {loaded.status === "failed" && (
        <p class="problem" role="alert">
          {text.unreadable(loaded.message)}
        </p>
      )}
      {loaded.status === "ready" && loaded.records.length === 0 && (
        <p class="setting-hint telemetry-empty" role="status">
          {text.empty}
        </p>
      )}
      {loaded.status === "ready" && loaded.records.length > 0 && <TelemetryTables text={text} records={loaded.records} taskName={taskName} providerName={providerName} formats={formats} />}
      {saveFile && (
        <SettingRow title={text.exportTitle} hint={text.exportHint}>
          <button type="button" disabled={loaded.status !== "ready" || loaded.records.length === 0} onClick={() => void exportRecords()}>
            {text.export}
          </button>
        </SettingRow>
      )}
      {notice && (
        <p class={notice.kind === "problem" ? "problem" : "notice"} role={notice.kind === "problem" ? "alert" : "status"}>
          {notice.text}
        </p>
      )}
    </>
  );
}

interface TelemetryTablesProps {
  text: Messages["setup"]["dialog"]["telemetry"];
  records: readonly AiCallRecord[];
  taskName: (task: AiTaskId | undefined) => string;
  providerName: (provider: string) => string;
  formats: ReturnType<typeof formatsFor>;
}

function TelemetryTables({ text, records, taskName, providerName, formats }: TelemetryTablesProps) {
  const totals = summarizeAiCalls(records);
  const overall = callQuality(records);
  const columns = text.columns;
  return (
    <>
      <p class="telemetry-summary" role="status">
        {text.summary(totals.calls, text.cost(formats.usd(totals.estimatedUsd), totals.unknownCostCalls), formats.percent(overall.cacheHitShare ?? 0))}
      </p>
      <h4>{text.costTitle}</h4>
      <div class="telemetry-table-scroll">
        <table class="telemetry-table" data-table="cost">
          <thead>
            <tr>
              <th scope="col">{columns.month}</th>
              <th scope="col">{columns.task}</th>
              <th scope="col">{columns.calls}</th>
              <th scope="col">{columns.cost}</th>
            </tr>
          </thead>
          <tbody>
            {/* Newest month first: the row of the month that is running is the one that matters. */}
            {[...costByMonthAndTask(records)].reverse().map((row) => (
              <tr key={`${row.month}-${row.task ?? ""}`}>
                <th scope="row">{row.month}</th>
                <td>{taskName(row.task)}</td>
                <td>{formats.number(row.calls)}</td>
                <td>{text.cost(formats.usd(row.estimatedUsd), row.unknownCostCalls)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h4>{text.qualityTitle}</h4>
      <p class="setting-hint">{text.qualityHint}</p>
      <div class="telemetry-table-scroll">
        <table class="telemetry-table" data-table="quality">
          <thead>
            <tr>
              <th scope="col">{columns.task}</th>
              <th scope="col">{columns.provider}</th>
              <th scope="col">{columns.calls}</th>
              <th scope="col">{columns.errorRate}</th>
              <th scope="col">{columns.median}</th>
              <th scope="col">{columns.p95}</th>
              <th scope="col">{columns.cacheShare}</th>
            </tr>
          </thead>
          <tbody>
            {qualityByTaskAndProvider(records).map((row) => (
              <tr key={`${row.task ?? ""}-${row.provider}`}>
                <th scope="row">{taskName(row.task)}</th>
                <td>{providerName(row.provider)}</td>
                <td>{formats.number(row.calls)}</td>
                <td>{text.errorRate(row.errorRate, row.errorCalls, row.sentCalls)}</td>
                <td>{text.milliseconds(row.latencyMedianMs)}</td>
                <td>{text.milliseconds(row.latencyP95Ms)}</td>
                <td>{text.cacheShare(row.cacheHitShare)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
