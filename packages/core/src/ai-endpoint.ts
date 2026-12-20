/**
 * The endpoint of an OpenAI-compatible AI provider: the two fixed ones, and the check that decides whether an
 * address is usable. The fixed endpoints are the only ones a static Content Security Policy on the published
 * page can admit; any other address works only where the page is not bound to a static policy (the local web app).
 */

/** OpenAI's API, including the path the OpenAI-compatible endpoints share. */
export const OPENAI_ENDPOINT = "https://api.openai.com/v1";

/** Ollama's OpenAI-compatible API on its default port. */
export const OLLAMA_ENDPOINT = "http://localhost:11434/v1";

/** Anthropic's Messages API. */
export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";

/** Gemini's model API; a model and a method follow it. */
export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/** The endpoints that work on the published page. A change here is a change of what the page may connect to. */
export const FIXED_AI_ENDPOINTS: readonly string[] = [OPENAI_ENDPOINT, OLLAMA_ENDPOINT];

/**
 * The origins (scheme, host and port) of every AI provider the adapters call: the fixed endpoints plus Anthropic and
 * Gemini. This is what a static Content Security Policy has to admit; it is derived from the constants the adapters
 * use, so a provider added here cannot be left out of the policy.
 */
export const FIXED_AI_ORIGINS: readonly string[] = [
  ...new Set([...FIXED_AI_ENDPOINTS, ANTHROPIC_MESSAGES_URL, GEMINI_API_BASE].map((address) => new URL(address).origin)),
];

/** Why an address is not usable as an endpoint. */
export type AiEndpointProblem =
  | "empty"
  | "not-a-url"
  /** Not http or https. */
  | "scheme"
  /** http to a host that is not on this machine: key and CV would travel unencrypted. */
  | "insecure"
  /** User name or password in the address. */
  | "credentials"
  /** A query or fragment in the address. */
  | "query"
  /** Not one of the fixed endpoints, and a custom endpoint is not allowed here. */
  | "not-fixed";

export type AiEndpointCheck = { ok: true; endpoint: string } | { ok: false; problem: AiEndpointProblem; message: string };

export interface AiEndpointOptions {
  /** Whether an address other than a fixed endpoint is allowed. Only the local web app allows it. */
  custom: boolean;
  /**
   * Further endpoints that pass without `custom`: the ones a self-hosted build admits in its Content Security Policy.
   * Each is compared in the checked form (see `checkAiEndpoint`). Empty by default, so the fixed two stay the only ones.
   */
  allowed?: readonly string[];
}

const MESSAGES: Record<AiEndpointProblem, string> = {
  empty: "The endpoint is empty",
  "not-a-url": "The endpoint is not a valid address",
  scheme: "The endpoint must start with http:// or https://",
  insecure: "An endpoint that is not on this machine must use https://",
  credentials: "The endpoint must not contain a user name or password; use the key field instead",
  query: "The endpoint must not contain a query or a fragment",
  "not-fixed": `Only ${FIXED_AI_ENDPOINTS.join(" and ")} work here; another endpoint works only in the local web app`,
};

function rejected(problem: AiEndpointProblem): AiEndpointCheck {
  return { ok: false, problem, message: MESSAGES[problem] };
}

/**
 * Whether a host name (as `URL.hostname` or `location.hostname` gives it) is this machine: `localhost`, any
 * `*.localhost` name, the IPv4 loopback range 127.0.0.0/8 and the IPv6 loopback address. The one definition the
 * endpoint check and the web app's "local page" check share.
 */
export function isThisMachine(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "[::1]" || host === "::1") return true;
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return octets !== null && octets[1] === "127" && octets.slice(1).every((octet) => Number(octet) <= 255);
}

/**
 * Checks an endpoint address before it is used and returns it in one form: scheme, host, port and path without a
 * trailing slash, with `/v1` when the address has no path (so `http://localhost:11434` is Ollama's endpoint).
 * Without `custom`, only the fixed endpoints pass.
 */
export function checkAiEndpoint(input: string, options: AiEndpointOptions): AiEndpointCheck {
  const text = input.trim();
  if (text === "") return rejected("empty");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return rejected("not-a-url");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return rejected("scheme");
  if (url.username !== "" || url.password !== "") return rejected("credentials");
  if (url.search !== "" || url.hash !== "") return rejected("query");
  if (url.protocol === "http:" && !isThisMachine(url.hostname)) return rejected("insecure");
  const path = url.pathname.replace(/\/+$/, "");
  const endpoint = `${url.origin}${path === "" ? "/v1" : path}`;
  if (!options.custom && !FIXED_AI_ENDPOINTS.includes(endpoint) && !(options.allowed ?? []).includes(endpoint)) return rejected("not-fixed");
  return { ok: true, endpoint };
}

/**
 * The endpoints of a self-hosted build, from a comma-separated list of addresses. Each is checked like a custom
 * endpoint and returned in the checked form; an entry that is not usable is an error, so that a build never ships a
 * policy that silently lacks an endpoint someone configured. An empty or missing list gives none.
 */
export function parseAiEndpointList(value: string | undefined): string[] {
  const entries = (value ?? "").split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
  return [
    ...new Set(
      entries.map((entry) => {
        const check = checkAiEndpoint(entry, { custom: true });
        if (!check.ok) throw new Error(`Invalid AI endpoint "${entry}" in the build configuration: ${check.message}`);
        return check.endpoint;
      }),
    ),
  ];
}

/** The origins (scheme, host and port) of a list of checked endpoints, without those the fixed policy already has. */
export function aiEndpointOrigins(endpoints: readonly string[]): string[] {
  return [...new Set(endpoints.map((endpoint) => new URL(endpoint).origin))].filter((origin) => !FIXED_AI_ORIGINS.includes(origin));
}
