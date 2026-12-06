import { runSources } from "./runner.js";
import type { SourcePlugin } from "./plugin.js";
import type { Transport } from "./transport.js";

/** How a test request for a key went: `works`, `unverified` (the source could not be asked), or `failed` with the reason. */
export interface CredentialTestResult {
  result: "works" | "unverified" | "failed";
  message?: string;
}

/** Removes every occurrence of the secrets, also as a percent-encoded URL part, from a message. Blank secrets are skipped. */
function withoutSecrets(message: string, secrets: readonly string[]): string {
  return secrets
    .filter((secret) => secret !== "")
    .flatMap((secret) => [secret, encodeURIComponent(secret)])
    .reduce((text, secret) => text.split(secret).join("***"), message);
}

/**
 * Sends one request that uses the key, through the runner, and says whether the source accepted it.
 * `others` are the plugin's other credential values by credential id. Messages contain neither the key nor the other credentials.
 */
export async function testCredential(
  plugin: SourcePlugin,
  credentialId: string,
  value: string,
  others: Readonly<Record<string, string>>,
  transport: Transport,
): Promise<CredentialTestResult> {
  const config = { searchTerms: ["engineer"], credentials: { ...others, [credentialId]: value }, settings: { maxPages: 1 } };
  const secrets = [value, ...Object.values(others)];
  try {
    const { sources } = await runSources([plugin], { [plugin.id]: config }, transport, { roles: false, dedupe: false, maxPages: 1 });
    const status = sources[0];
    if (!status || status.state === "skipped") return { result: "unverified" };
    if (status.state === "error") return { result: "failed", message: withoutSecrets(status.errors[0]?.message ?? "The source did not accept the request", secrets) };
    return { result: "works" };
  } catch (error) {
    return { result: "failed", message: withoutSecrets(error instanceof Error ? error.message : "The test request failed", secrets) };
  }
}
