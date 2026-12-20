# Decision: which requests the proxy trusts when it runs behind the page's own web server

Status: decided 2026-12-20. Spec: self-hosted server mode (ROADMAP). Code: `apps/proxy/src/proxy.ts`, `apps/proxy/src/origins.ts`, `apps/proxy/src/node-server.ts`.

## Problem

The Worker accepts a request only when its `Origin` header names an allowed page. A self-hosted page can reach the proxy in two ways:

1. **Another origin** (the proxy has its own domain). The browser sends `Origin: https://<page>` and applies CORS. The page's origin has to be on the list.
2. **The same origin** (the page's web server forwards a path such as `/proxy/` to the proxy). The browser does not apply CORS, and for a GET it **sends no `Origin` header**. It does send `Sec-Fetch-Site: same-origin`. The Worker's rule (no origin: 403) would refuse every request.

## Decision

- `ALLOWED_ORIGINS` (comma-separated) adds exact origins to the Pages app and local development. An entry must be an origin as a browser writes it: `https://host[:port]` in lower case, no path, no wildcard, no user info; `http://` only for `localhost` and `127.0.0.1`. The Node runtime refuses to start with a bad entry; the Worker ignores a bad entry (it only ever narrows what is allowed). The defaults do not change.
- The proxy trusts a request **without `Origin`** only when the deployment sets `SAME_ORIGIN=1` (option `sameOrigin`) **and** the request carries `Sec-Fetch-Site: same-origin`. Such an answer has no CORS headers. Without `SAME_ORIGIN=1` the behaviour is the Worker's: 403.
- A request that sends an `Origin` header is judged by that header alone; `SAME_ORIGIN=1` never lets a foreign origin through.
- A same-origin request gets GET only. A preflight without origin gets 405 (a same-origin page never sends one), and every other method gets 405 as before. The allowlist (host, path, header), the rate limit, no redirects, no cache and no logging apply unchanged.
- `SAME_ORIGIN` is separate from `TRUST_PROXY`. `TRUST_PROXY` says how many reverse proxies append to `X-Forwarded-For`, that is, who the client is for the rate limit. `SAME_ORIGIN` says which requests count as the page's own. A deployment may need one without the other.

## What this protects, and what it does not

`Origin` and `Sec-Fetch-Site` are set by the browser and cannot be changed by a page's JavaScript, so another website cannot make a visitor's browser use this proxy. A script outside a browser (curl) can write any header, with the Pages origin as well as with `Sec-Fetch-Site`; the origin check was never a defence against it. That is the job of the allowlist (only the Bundesagentur's two paths, and its key still has to come from the caller), the rate limit and the missing cookies and credentials.

The consequence for `SAME_ORIGIN=1`: the proxy container must not be published on its own. Only the page's web server reaches it (a container network, no `ports:`), so that browsers can come only through the page. If it is reachable directly, anyone can send the header, and the only limits left are the allowlist and the rate limit.

## Alternatives not taken

- A fixed secret header set by the web server (`X-Proxy-Auth`). It would work for the same-origin path but adds a secret to configure, and gains nothing a closed container network does not give. It can be added later without changing the rules above.
- Treating every request without `Origin` as the page's own. It would also admit every curl request by default, and the Worker (which has no web server in front) would change its behaviour. Rejected.
- A pure nginx `location` with the allowlist instead of the Node runtime. It would have to enforce the path allowlist after normalization (`..`, `%2e%2e`, `//`, `@`, `:port` in the host part), pass only `X-API-Key`, drop cookies and the client address, refuse redirects, answer the preflight itself and rate limit per client with a 429. nginx can do each of these separately with `map`, `limit_req` and `proxy_intercept_errors`, but not as one rule set that the proxy's tests can run against both runtimes. The Node runtime reuses the Worker's handler and its tests, so no rule exists twice. Rejected.
