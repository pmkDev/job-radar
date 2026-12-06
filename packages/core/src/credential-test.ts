import { runSources } from "./runner.js";
import type { SourcePlugin } from "./plugin.js";
import type { Transport } from "./transport.js";

/** How a test request for a key went: `works`, `unverified` (the source could not be asked), or `failed` with the reason. */
export interface CredentialTestResult {
  result: "works" | "unverified" | "failed";
  message?: string;
}

/** Removes every occurrence of a secret from a message. */
function withoutSecret(message: string, secret: string): string {
  return message.split(secret).join("***");
}

/**
 * Sends one request that uses the key, through the runner, and says whether the source accepted it.
 * `others` are the plugin's other credential values by credential id. Messages never contain the key.
 */
export async function testCredential(
  plugin: SourcePlugin,
  credentialId: string,
  value: string,
  others: Readonly<Record<string, string>>,
  transport: Transport,
): Promise<CredentialTestResult> {
  const config = { searchTerms: ["engineer"], credentials: { ...others, [credentialId]: value }, settings: { maxPages: 1 } };
  try {
    const { sources } = await runSources([plugin], { [plugin.id]: config }, transport, { roles: false, dedupe: false, maxPages: 1 });
    const status = sources[0];
    if (!status || status.state === "skipped") return { result: "unverified" };
    if (status.state === "error") return { result: "failed", message: withoutSecret(status.errors[0]?.message ?? "The source did not accept the request", value) };
    return { result: "works" };
  } catch (error) {
    return { result: "failed", message: withoutSecret(error instanceof Error ? error.message : "The test request failed", value) };
  }
}
