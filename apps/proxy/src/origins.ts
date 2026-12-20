/** The web app on GitHub Pages. */
export const PAGES_ORIGIN = "https://pmkdev.github.io";

/** A local development server (`npm run dev`, `vite preview`) on any port. */
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

/** Whether an origin is a local development server: `http://localhost` or `http://127.0.0.1`, any port. */
function isLocalOrigin(origin: string): boolean {
  return LOCAL_ORIGIN.test(origin);
}

/** The result of reading a list of extra origins: the usable ones, and the entries that were refused. */
export interface ParsedOrigins {
  origins: string[];
  invalid: string[];
}

/**
 * Reads a comma-separated list of extra origins (`ALLOWED_ORIGINS`). An entry has to be an origin exactly as a
 * browser sends it in `Origin`: `https://<host>[:port]` in lower case, with no path, no trailing slash, no user
 * info and no wildcard; `http://` only on a local development address. Anything else is refused, never guessed at.
 */
export function parseAllowedOrigins(value: string | undefined): ParsedOrigins {
  const origins: string[] = [];
  const invalid: string[] = [];
  for (const entry of (value ?? "").split(",").map((part) => part.trim()).filter((part) => part !== "")) {
    const url = URL.parse(entry);
    // The URL parser accepts `*` and other characters in a host; a host name here is letters, digits, dots and hyphens.
    const exact = url !== null && url.origin === entry && url.username === "" && url.password === "" && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(url.hostname);
    if (exact && (url.protocol === "https:" || isLocalOrigin(entry))) origins.push(entry);
    else invalid.push(entry);
  }
  return { origins: [...new Set(origins)], invalid };
}

/**
 * Whether a browser page of this origin may use the proxy: the Pages app, local development, and the extra origins
 * a deployment names (none by default).
 */
export function isAllowedOrigin(origin: string | null, extra: readonly string[] = []): origin is string {
  return origin !== null && (origin === PAGES_ORIGIN || isLocalOrigin(origin) || extra.includes(origin));
}
