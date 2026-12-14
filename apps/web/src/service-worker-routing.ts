/** What the service worker does with a request: answer from the cache (`shell`, with the cached file's address) or leave it alone (`network`). */
export type Route = { kind: "shell"; file: string } | { kind: "network" };

const NETWORK: Route = { kind: "network" };

/** The address without its query and fragment. */
function withoutQuery(address: URL): string {
  return `${address.origin}${address.pathname}`;
}

/**
 * Decides, from the request's address alone, whether the service worker answers from its cache. Only the app's own
 * files that the build listed (`precache`, paths relative to the worker's `scope`) and the start page itself (the scope's
 * address, which is the page's `index.html`) come from the cache. Everything else (sources, the proxy, AI providers,
 * model weights, files of other origins) is not touched, so the worker never sees or stores keys, jobs or answers.
 */
export function routeOf(requestUrl: string, scope: string, precache: readonly string[]): Route {
  let address: URL;
  let root: URL;
  try {
    address = new URL(requestUrl);
    root = new URL(scope);
  } catch {
    return NETWORK;
  }
  if (address.origin !== root.origin) return NETWORK;
  const target = withoutQuery(address);
  if (target === withoutQuery(root)) return { kind: "shell", file: "index.html" };
  const file = precache.find((entry) => withoutQuery(new URL(entry, root)) === target);
  return file === undefined ? NETWORK : { kind: "shell", file };
}
