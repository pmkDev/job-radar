import { findCompany, telemetrySinkOn, type AiTelemetrySink, type ApplicationAnswerStore, type ApplicationStore, type CacheStore, type CvVersionStore, type ExplanationStore, type LabelStore, type OpenPositionStore, type ProfileStore, type RegionDefinition, type RerankCache, type ResearchStore, type ShortlistStore, type SourcePlugin, type TelemetryStore, type VectorStore } from "@job-radar/core";
import type { BrowserModel } from "../browser-embedder.js";
import type { PersistentStorage } from "../persistent-storage.js";
import type { CompanyEntry } from "@job-radar/sources";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ClaudeRuntime } from "../artifact-api.js";
import { aiKeyTester, aiProviderFactory } from "../ai-keys.js";
import { languageFor, loadLanguageChoice, messagesFor, saveLanguageChoice, type LanguageChoice } from "../i18n/language.js";
import { keyTester } from "../key-tester.js";
import { jobTexts } from "../full-text.js";
import { loadRadar, radarView, reaches } from "../radar.js";
import { radarOptionsOf, type RunSettings } from "../radar-settings.js";
import { localStorageMarkStore } from "../marks-store.js";
import { detectRuntime, type LiveQueries, type Runtime } from "../runtime.js";
import { snapshotView, type Snapshot } from "../snapshot.js";
import { sourceCredits } from "../source-credits.js";
import type { KeyValueStore } from "../view-settings.js";
import { App } from "./App.js";
import { SnapshotBar } from "./SnapshotBar.js";

const NO_RESULT = { sources: [], jobs: [] };

interface RuntimeAppProps {
  /** `window.claude`; undefined outside an artifact. */
  claude: ClaudeRuntime | undefined;
  /** The browser's storage: settings, keys, the company list, and marks where the artifact's database is not available. */
  storage: KeyValueStore | undefined;
  plugins: readonly SourcePlugin[];
  starterCompanies: readonly CompanyEntry[];
  /** Where normalized results are kept between visits. */
  cacheStore: CacheStore;
  /** The languages the browser prefers, most preferred first. */
  languages: readonly string[];
  saveFile?: (name: string, text: string) => void;
  /** The `fetch` of the local transport; defaults to the global one. */
  fetch?: typeof fetch;
  /** The job-radar proxy's base URL, for the sources without CORS it forwards; unset: off. */
  proxyUrl?: string | undefined;
  /**
   * Whether the page may call an AI endpoint other than OpenAI's and `localhost:11434`. True only in the local web
   * app: the published page's Content Security Policy is static and cannot admit an address chosen later.
   */
  customEndpoints?: boolean;
  /** The AI endpoints of a self-hosted build, usable besides the fixed ones; they are in its policy. */
  allowedEndpoints?: readonly string[];
  /** Where the profile is kept; without it the settings have no profile section. */
  profileStore?: ProfileStore;
  /** Where the ratings of postings are kept; without it postings cannot be rated. */
  labelStore?: LabelStore;
  /** Where the open positions per company board are recorded and read; without it nothing is recorded and the detail page shows no trend. */
  openPositionStore?: OpenPositionStore;
  /** Where applications are kept; used outside the claude.ai artifact only, which has none. */
  applicationStore?: ApplicationStore;
  /** Where saved CV versions are kept; without it a CV is not saved. */
  cvVersionStore?: CvVersionStore;
  /** Where answers to application questions are kept; without it none are stored. */
  answerStore?: ApplicationAnswerStore;
  /** Where finished fit explanations are kept, so that a posting is shown again without a call; without it every press asks the provider. */
  explanationStore?: ExplanationStore;
  /** Where finished employer research is kept for 30 days, so that every posting of a company shows it without a call; without it every research is only kept for this visit. */
  researchStore?: ResearchStore;
  /** Where the record of each AI call is kept, on this device only; without it no record is kept. The records go into the backup. */
  telemetryStore?: TelemetryStore;
  /** Where the last shortlist of each role variant is kept; without it a shortlist is gone when the page closes. */
  shortlistStore?: ShortlistStore;
  /** The embedding vectors of earlier shortlist runs, so that a later run embeds only new or changed postings. */
  vectorStore?: VectorStore;
  /** The reranking results of earlier shortlist runs, so that a later run scores only new or changed postings. */
  rerankCache?: RerankCache;
  /** Asks the browser to keep the local data; without it nothing is asked. */
  requestPersistence?: () => Promise<PersistentStorage>;
  /** The model that runs in the browser, for the embedding task; without it the AI tasks page shows no download. */
  browserModel?: BrowserModel;
  /** The clock for filters, marks and the snapshot's age; defaults to `Date.now`. */
  now?: () => number;
}

/** The radar's loader, full-text loader, company search and key test for live queries through `live`. */
const NO_ENDPOINTS: readonly string[] = [];

function liveServices({ transport, reach }: LiveQueries, plugins: readonly SourcePlugin[], cacheStore: CacheStore, customEndpoints: boolean, telemetry: AiTelemetrySink | undefined, allowedEndpoints: readonly string[]) {
  // The full texts load with the transport, cache and credentials of the load that returned the job.
  const texts = jobTexts();
  const load = (region: RegionDefinition | undefined, companies: readonly CompanyEntry[], run?: RunSettings) =>
    texts.load(
      {
        plugins,
        companies,
        transport,
        reach,
        cache: { store: cacheStore, ...(run ? { freshnessMs: run.freshnessMs } : {}) },
        ...(region ? { region } : {}),
        ...(run ? radarOptionsOf(plugins, run) : {}),
      },
      loadRadar,
    );
  // A company search asks every board system the transport can call.
  const find = (query: string) => findCompany(query, { plugins: plugins.filter((plugin) => reaches(plugin, reach)), transport });
  return { load, loadText: texts.text, find, testKey: keyTester(transport, reach), testAiKey: aiKeyTester(transport, customEndpoints, telemetry, allowedEndpoints), createAiProvider: aiProviderFactory(transport, customEndpoints, telemetry, allowedEndpoints) };
}

/**
 * The app where it runs (see `detectRuntime`): live queries where the transport allows them, else the snapshot view.
 * In the language the user chose in the settings, or else the one the browser prefers.
 */
export function RuntimeApp({ claude, storage, plugins, starterCompanies, cacheStore, languages, saveFile, fetch, proxyUrl, customEndpoints = false, allowedEndpoints = NO_ENDPOINTS, profileStore, labelStore, openPositionStore, applicationStore, answerStore, cvVersionStore, explanationStore, researchStore, telemetryStore, shortlistStore, vectorStore, rerankCache, requestPersistence, browserModel, now = Date.now }: RuntimeAppProps) {
  const [choice, setChoice] = useState<LanguageChoice>(() => loadLanguageChoice(storage));
  const messages = messagesFor(languageFor(choice, languages));
  // Set during the render, not in an effect, so that the first paint already has the right `lang`; setting it twice is harmless.
  document.documentElement.lang = messages.locale;
  const languageSwitch = {
    choice,
    onChange: (next: LanguageChoice) => {
      setChoice(next);
      saveLanguageChoice(storage, next);
    },
  };

  const [runtime, setRuntime] = useState<Runtime | undefined>();
  const [detections, setDetections] = useState(0);
  useEffect(() => {
    let current = true;
    detectRuntime({ claude, storage, proxyUrl, ...(fetch ? { fetch } : {}) }).then(
      (detected) => current && setRuntime(detected),
      // Should detection fail all the same, the app still shows snapshots and keeps marks in the browser.
      () => current && setRuntime({ kind: "artifact-browser", markStore: localStorageMarkStore(storage) }),
    );
    return () => {
      current = false;
    };
  }, [detections]);
  // The sink writes into the local store only; a record that cannot be written is dropped, never shown or sent.
  const telemetry = useMemo(() => (telemetryStore ? telemetrySinkOn(telemetryStore).sink : undefined), [telemetryStore]);
  const live = useMemo(() => (runtime?.live ? liveServices(runtime.live, plugins, cacheStore, customEndpoints, telemetry, allowedEndpoints) : undefined), [runtime, telemetry]);
  const [snapshot, setSnapshot] = useState<Snapshot | undefined>();
  const showSnapshot = useMemo(
    () => async () => (snapshot ? snapshotView(plugins, snapshot) : radarView(plugins, NO_RESULT, undefined, "any")),
    [snapshot],
  );
  const systems = useMemo(() => new Map(plugins.map(({ id, label }) => [id, label])), [plugins]);
  const credits = useMemo(() => sourceCredits(plugins), [plugins]);

  if (!runtime) return <p class="summary">{messages.runtime.starting}</p>;
  const shared = { messages, storage, markStore: runtime.markStore, starterCompanies, systems, credits, now, ...(browserModel ? { browserModel } : {}), ...(saveFile ? { saveFile } : {}), ...(profileStore ? { profileStore } : {}), ...(labelStore ? { labelStore } : {}), ...(openPositionStore ? { openPositionStore } : {}), ...(answerStore ? { answerStore } : {}), ...(explanationStore ? { explanationStore } : {}), ...(researchStore ? { researchStore } : {}), ...(telemetryStore ? { telemetryStore } : {}), ...(telemetry ? { telemetrySink: telemetry } : {}), ...(shortlistStore ? { shortlistStore } : {}), ...(vectorStore ? { vectorStore } : {}), ...(rerankCache ? { rerankCache } : {}), ...(applicationStore && runtime.kind === "local" ? { applicationStore, ...(cvVersionStore ? { cvVersionStore } : {}) } : {}) };
  if (live && runtime.live) {
    return <App {...shared} load={live.load} loadText={live.loadText} language={languageSwitch} find={live.find} plugins={plugins} testKey={live.testKey} testAiKey={live.testAiKey} createAiProvider={live.createAiProvider} {...(requestPersistence ? { requestPersistence } : {})} customEndpoints={customEndpoints} allowedEndpoints={allowedEndpoints} reach={runtime.live.reach} />;
  }
  // Without live queries there is nothing to set up: no keys, no sources to switch.
  return (
    <App
      {...shared}
      load={showSnapshot}
      reach="any"
      banner={
        <SnapshotBar
          messages={messages}
          snapshot={snapshot}
          onOpen={setSnapshot}
          requestLiveAccess={runtime.requestLiveAccess}
          onLiveAccess={() => setDetections((count) => count + 1)}
          liveDenied={runtime.liveAccess === "denied"}
          now={now}
        />
      }
    />
  );
}
