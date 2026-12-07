import { testCredential, type CredentialTestResult, type SourcePlugin, type Transport } from "@job-radar/core";
import { reaches, type Reach } from "./radar.js";

/** Sends one test request for a key and says how it went. `others` are the source's other credential values by credential id. */
export type KeyTester = (plugin: SourcePlugin, credentialId: string, value: string, others: Readonly<Record<string, string>>) => Promise<CredentialTestResult>;

/**
 * The key test of the web app, through the app's transport. A source the transport cannot call (no CORS and no proxy
 * for it, in a browser) is not asked: its key is saved and reported as unverified. Through the desktop app (`any`)
 * every key is tested, through the proxy (`proxy`) the keys of the sources it forwards as well.
 */
export function keyTester(transport: Transport, reach: Reach = "browser"): KeyTester {
  return async (plugin, credentialId, value, others) =>
    reaches(plugin, reach) ? testCredential(plugin, credentialId, value, others, transport) : { result: "unverified" };
}
