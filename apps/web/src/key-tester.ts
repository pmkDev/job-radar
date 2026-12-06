import { testCredential, type CredentialTestResult, type SourcePlugin, type Transport } from "@job-radar/core";
import { runsInBrowser } from "./radar.js";

/** Sends one test request for a key and says how it went. `others` are the source's other credential values by credential id. */
export type KeyTester = (plugin: SourcePlugin, credentialId: string, value: string, others: Readonly<Record<string, string>>) => Promise<CredentialTestResult>;

/**
 * The key test of the web app. A source a browser cannot call (no CORS) is not asked: its key is saved and
 * reported as unverified.
 */
export function keyTester(transport: Transport): KeyTester {
  return async (plugin, credentialId, value, others) =>
    runsInBrowser(plugin) ? testCredential(plugin, credentialId, value, others, transport) : { result: "unverified" };
}
