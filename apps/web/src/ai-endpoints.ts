import { checkAiEndpoint, OLLAMA_ENDPOINT, OPENAI_ENDPOINT } from "@job-radar/core";
import type { AiEndpointProvider } from "./ai-keys.js";
import type { KeyValueStore } from "./view-settings.js";

/** The endpoints a person chose in the local web app, by provider. Only a custom endpoint is stored; no key is ever part of it. */
export type AiEndpoints = Readonly<Partial<Record<AiEndpointProvider, string>>>;

export const AI_ENDPOINTS_STORAGE_KEY = "job-radar.web.ai-endpoints";

/** The endpoint a provider uses until a person chooses another. */
export const DEFAULT_AI_ENDPOINTS: Readonly<Record<AiEndpointProvider, string>> = { openai: OPENAI_ENDPOINT, ollama: OLLAMA_ENDPOINT };

/**
 * The saved custom endpoints. An entry that is no longer valid, or that is not allowed here (the published page
 * admits only the fixed endpoints and those of its build), is dropped. Never throws.
 */
export function loadAiEndpoints(storage: KeyValueStore | undefined, customEndpoints: boolean, allowedEndpoints: readonly string[] = []): AiEndpoints {
  if (!customEndpoints && allowedEndpoints.length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage?.getItem(AI_ENDPOINTS_STORAGE_KEY) ?? "null");
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const endpoints: Partial<Record<AiEndpointProvider, string>> = {};
  for (const provider of Object.keys(DEFAULT_AI_ENDPOINTS) as AiEndpointProvider[]) {
    const value: unknown = (parsed as Record<string, unknown>)[provider];
    if (typeof value !== "string") continue;
    const check = checkAiEndpoint(value, { custom: customEndpoints, allowed: allowedEndpoints });
    if (check.ok && check.endpoint !== DEFAULT_AI_ENDPOINTS[provider]) endpoints[provider] = check.endpoint;
  }
  return endpoints;
}

/** Saves the custom endpoints; a missing or failing storage only means they are not kept. Returns whether they were saved. */
export function saveAiEndpoints(storage: KeyValueStore | undefined, endpoints: AiEndpoints): boolean {
  try {
    if (!storage) return false;
    storage.setItem(AI_ENDPOINTS_STORAGE_KEY, JSON.stringify(endpoints));
    return true;
  } catch {
    return false;
  }
}

/** The endpoint a provider uses: the one a person chose, else its own address. */
export function endpointOf(endpoints: AiEndpoints, provider: AiEndpointProvider): string {
  return endpoints[provider] ?? DEFAULT_AI_ENDPOINTS[provider];
}
