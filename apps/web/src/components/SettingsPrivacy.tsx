import { ANTHROPIC_MESSAGES_URL, BROWSER_MODEL, GEMINI_API_BASE, OLLAMA_ENDPOINT, OPENAI_ENDPOINT, type AiCapabilities } from "@job-radar/core";
import { aiCapabilitiesOf, AI_KEY_PROVIDERS, isKeyOptional, type AiKeyProvider } from "../ai-keys.js";
import type { PersistentStorage } from "../persistent-storage.js";
import type { Messages } from "../i18n/en.js";

const CAPABILITIES = ["structuredOutput", "pdfInput", "embeddings", "webSearch"] as const satisfies readonly (keyof AiCapabilities)[];

/** The part of the repository documentation that describes the Content Security Policy in detail. */
export const POLICY_DOCS_URL = "https://github.com/pmkDev/job-radar/blob/main/apps/web/README.md#content-security-policy";

/** Where each provider's requests go: the constants the adapters use, so that the page cannot name another address. */
const ADDRESSES: Record<AiKeyProvider, string> = {
  anthropic: ANTHROPIC_MESSAGES_URL,
  gemini: GEMINI_API_BASE,
  openai: OPENAI_ENDPOINT,
  ollama: OLLAMA_ENDPOINT,
};

interface SettingsPrivacyProps {
  messages: Messages;
  /** Whether the browser keeps the data, once asked; undefined where the page asks nothing (the status row is then left out). */
  persistence?: PersistentStorage | "pending" | undefined;
}

/**
 * The "Data and privacy" page: no job-radar server, what stays in the browser, what is sent to other services, where the
 * keys live. The providers' addresses, key requirements and capabilities are read from the code that uses them, so the
 * table cannot drift from what the adapters do.
 */
export function SettingsPrivacy({ messages, persistence }: SettingsPrivacyProps) {
  const text = messages.setup.dialog.privacy;
  const ai = messages.setup.dialog.ai;
  return (
    <div class="privacy-page">
      <p>{text.intro}</p>

      <h4>{text.noServer.title}</h4>
      <p>{text.noServer.body}</p>

      <h4>{text.browser.title}</h4>
      <ul>
        {text.browser.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p>{text.browser.keep}</p>
      {persistence !== undefined && (
        <p data-persistence={persistence}>
          <strong>{text.browser.persistence.title}:</strong> {text.browser.persistence[persistence]}
        </p>
      )}

      <h4>{text.sent.title}</h4>
      <p>{text.sent.intro}</p>
      <ul>
        {text.sent.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p>{text.sent.direct}</p>
      <p>{text.sent.nothingElse}</p>

      <h4>{text.model.title}</h4>
      <p>{text.model.body(new URL(BROWSER_MODEL.host).host)}</p>

      <h4>{text.keys.title}</h4>
      <ul>
        {text.keys.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p class="notice">{text.keys.risk}</p>
      <p>{text.keys.dedicated}</p>

      <h4>{text.backup.title}</h4>
      <p>{text.backup.body}</p>

      <h4>{text.connections.title}</h4>
      <p>{text.connections.body}</p>
      <p>{text.connections.devServer}</p>
      <p>
        <a href={POLICY_DOCS_URL} target="_blank" rel="noopener noreferrer">
          {text.connections.docs}
        </a>
      </p>

      <h4>{text.providers.title}</h4>
      <p>{text.providers.hint}</p>
      <table class="privacy-providers" data-table="providers">
        <thead>
          <tr>
            <th scope="col">{text.providers.columns.provider}</th>
            <th scope="col">{text.providers.columns.address}</th>
            <th scope="col">{text.providers.columns.key}</th>
            <th scope="col">{text.providers.columns.capabilities}</th>
          </tr>
        </thead>
        <tbody>
          {AI_KEY_PROVIDERS.map((provider) => {
            const capabilities = aiCapabilitiesOf(provider);
            const { host } = new URL(ADDRESSES[provider]);
            return (
              <tr key={provider} data-provider={provider}>
                <th scope="row">{ai.providers[provider]}</th>
                <td>{provider === "ollama" ? `${host} (${text.providers.yourComputer})` : host}</td>
                <td>{isKeyOptional(provider) ? text.providers.keyOptional : text.providers.keyRequired}</td>
                <td>
                  {CAPABILITIES.filter((capability) => capabilities[capability])
                    .map((capability) => ai.capabilityNames[capability])
                    .join(", ")}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
