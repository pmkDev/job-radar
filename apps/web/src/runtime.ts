import { fetchTransport, type Transport } from "@job-radar/core";
import type { ArtifactCapabilities, ClaudeRuntime, DesktopPermissionState } from "./artifact-api.js";
import { artifactMarkStore } from "./artifact-mark-store.js";
import { curlTransport } from "./curl-transport.js";
import { localStorageMarkStore, type MarkStore } from "./marks-store.js";
import { proxiedTransport, proxyUrlOf } from "./proxy.js";
import type { Reach } from "./radar.js";
import type { KeyValueStore } from "./view-settings.js";

/**
 * Where the app runs. `local`: a browser outside claude.ai (a local build, GitHub Pages). `artifact-desktop`: the
 * private artifact, installed as an app from the Claude desktop app. `artifact-browser`: the artifact anywhere else (a
 * browser tab, the artifact panel, a phone), where it cannot run curl and shows a snapshot file.
 */
export type RuntimeKind = "local" | "artifact-desktop" | "artifact-browser";

/** How the app queries the sources live: the transport and which sources it can call. */
export interface LiveQueries {
  transport: Transport;
  reach: Reach;
}

export interface Runtime {
  kind: RuntimeKind;
  /** Undefined where the app shows a snapshot file instead. */
  live?: LiveQueries;
  /** The artifact's own database (in the viewer's private part) inside an artifact, else the browser's storage. */
  markStore: MarkStore;
  /**
   * In the installed app before the person allowed full access: asks them for it, which lets the app run curl.
   * Call it from a click. Resolves whether access was granted; detect the runtime again afterwards.
   */
  requestLiveAccess?: () => Promise<boolean>;
  /** In the installed app: the state of its `full-access` permission, which live queries need. */
  liveAccess?: DesktopPermissionState;
}

export interface RuntimeEnvironment {
  /** `window.claude`; undefined outside an artifact. */
  claude: ClaudeRuntime | undefined;
  /** The browser's storage, for marks where the artifact's database is not available. API keys always stay there. */
  storage: KeyValueStore | undefined;
  /** The `fetch` of the local transport; defaults to the global one. */
  fetch?: typeof fetch;
  /**
   * The job-radar proxy's base URL from the build configuration. Outside an artifact, the sources it forwards (the
   * Bundesagentur) then run in the browser too. Unset or not a usable URL: off.
   */
  proxyUrl?: string | undefined;
}

/** `window.claude` if the page runs inside an artifact (an object with a `use` function), else undefined. */
export function claudeRuntimeOf(value: unknown): ClaudeRuntime | undefined {
  if (typeof value !== "object" || value === null || !("use" in value) || typeof value.use !== "function") return undefined;
  // The platform owns this object; its shape is the runtime contract that `ClaudeRuntime` describes.
  return value as ClaudeRuntime;
}

/** Marks in the artifact's database, or undefined where the store refuses the viewer's path. */
function databaseMarkStore(db: NonNullable<ArtifactCapabilities["db"]>, viewerId: string): MarkStore | undefined {
  try {
    return artifactMarkStore(db, viewerId);
  } catch {
    return undefined;
  }
}

/**
 * Picks transport and mark storage for where the app runs. Outside an artifact: `fetch` with the browser's HTTP cache
 * (through the proxy for the sources it forwards, when one is configured) and marks in the browser's storage. Inside: marks in the artifact's database when it and the viewer's id are
 * available, live queries through curl in the installed desktop app once full access is allowed, and a snapshot
 * view everywhere else. Nothing but marks goes to the artifact's database.
 */
export async function detectRuntime(environment: RuntimeEnvironment): Promise<Runtime> {
  const { claude, storage } = environment;
  if (!claude) {
    // The browser revalidates through its own HTTP cache (`cache: "no-cache"`), never with `If-*` headers, which
    // would trigger CORS preflights.
    const transport = fetchTransport({ revalidation: "browser-cache", ...(environment.fetch ? { fetch: environment.fetch } : {}) });
    const proxy = proxyUrlOf(environment.proxyUrl);
    const live: LiveQueries = proxy ? { transport: proxiedTransport(transport, proxy), reach: "proxy" } : { transport, reach: "browser" };
    return { kind: "local", live, markStore: localStorageMarkStore(storage) };
  }
  // A capability this view cannot run resolves null; a failure of any kind counts the same.
  const use = async <K extends keyof ArtifactCapabilities>(name: K): Promise<ArtifactCapabilities[K] | null> => {
    try {
      return await claude.use(name);
    } catch {
      return null;
    }
  };
  const [desktop, db, user] = await Promise.all([use("desktop"), use("db"), use("user")]);
  const viewerId = user ? await user.id().catch(() => null) : null;
  const markStore = (db && viewerId ? databaseMarkStore(db, viewerId) : undefined) ?? localStorageMarkStore(storage);
  const processes = desktop?.childProcess;
  const permissions = desktop?.permissions;
  if (!processes || !permissions) return { kind: "artifact-browser", markStore };
  const access = await permissions.state("full-access").catch(() => "unavailable" as const);
  if (access === "granted") return { kind: "artifact-desktop", live: { transport: curlTransport(processes), reach: "any" }, markStore, liveAccess: access };
  if (access !== "prompt") return { kind: "artifact-desktop", markStore, liveAccess: access };
  return {
    kind: "artifact-desktop",
    markStore,
    liveAccess: access,
    requestLiveAccess: async () => {
      const states = await permissions.request(["full-access"]).catch(() => undefined);
      return states?.["full-access"] === "granted";
    },
  };
}
