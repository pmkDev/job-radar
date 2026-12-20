# @job-radar/proxy

A minimal Cloudflare Worker that lets the web app call job APIs without CORS from the browser. First and only upstream: the Bundesagentur für Arbeit's Jobsuche API (`rest.arbeitsagentur.de`). The rules it follows are decision 12 of the [spec](../../docs/spec/monorepo-multi-source-radar.md).

## What it does

The web app sends a proxied request as `GET <proxy>/<host>/<path>?<query>`. The Worker forwards it to `https://<host>/<path>?<query>` and streams the answer back with its status and content type, plus CORS headers for the calling origin.

- **Allowlist only**: one host (`rest.arbeitsagentur.de`), its search (`/jobboerse/jobsuche-service/pc/v6/jobs`) and job detail (`/jobboerse/jobsuche-service/pc/v4/jobdetails/<id>`) paths, and one request header (`X-API-Key`). Every other host, path (also after `..` or encoded tricks) and header is refused or dropped; cookies, credentials and the client address never reach the upstream. Redirects are not followed.
- **GET only**: every other method gets 405. The CORS preflight (`OPTIONS`) for a GET with `X-API-Key` is answered by the Worker and never forwarded.
- **Origins**: `https://pmkdev.github.io` (the Pages app) and local development servers (`http://localhost` and `http://127.0.0.1`, any port), plus any exact origins the deployment names in `ALLOWED_ORIGINS` (none by default). A request without one of them gets 403 and no CORS header.
- **Rate limit**: 60 requests per client address and minute through Cloudflare's rate limiting binding (`RATE_LIMITER` in [`wrangler.toml`](wrangler.toml)); above it 429. Without the binding the Worker refuses to forward (503).
- **Keeps nothing**: no cache (`Cache-Control: no-store` on every answer, `cache: "no-store"` on the upstream request), no logs (the Worker writes none; Workers Logs are off in `wrangler.toml`), no job data, keys, client ids, search terms or request contents. Answers never repeat the request's URL, headers or key. The rate limiter's counters are Cloudflare's, per location and for the period only.

Tests (`npm test --workspace @job-radar/proxy`) cover each of these points against a fake upstream and a fake rate limiter, and check that the Bundesagentur plugin's own search and detail requests pass. With wrangler 4.171.1, `wrangler deploy --dry-run` accepts the configuration and `wrangler dev` answered a foreign host, a missing origin, a POST and a preflight as the tests expect. The Worker has not been deployed yet, and no request has reached the live Bundesagentur API through it.

## Deploying (by hand)

No workflow deploys the proxy, and no Cloudflare token or other secret belongs in the repository. You need Node 22 and a Cloudflare account (the free plan; check that it offers the Workers rate limiting binding).

1. In the Cloudflare dashboard, open *Workers & Pages* once and choose your `workers.dev` subdomain.
2. Log in from the repository: `cd apps/proxy`, then `npx wrangler@4.171.1 login`. Wrangler keeps the login in its own configuration in your home directory, not in the repository.
3. Deploy: `npx wrangler@4.171.1 deploy`. It prints the Worker's URL, `https://job-radar-proxy.<your subdomain>.workers.dev`.
4. Check it refuses what it should: `curl -i -H "Origin: https://pmkdev.github.io" https://job-radar-proxy.<your subdomain>.workers.dev/example.com/` answers 403, and the same request without the `Origin` header too.
5. Build the web app with the URL: `VITE_JOB_RADAR_PROXY_URL=https://job-radar-proxy.<your subdomain>.workers.dev npm run build --workspace @job-radar/web`. The Pages workflow does not set this variable yet; until it does, the Pages app keeps the Bundesagentur unavailable.
6. In the web app, turn the Bundesagentur on in the settings and enter its key (see the [README](../../README.md#sources-and-terms)). The key stays in the browser's storage and passes through the proxy in its header only.

Do not run `wrangler tail` on the deployed Worker: it would show the request URLs, search terms included. To remove the proxy: `npx wrangler@4.171.1 delete` in `apps/proxy`.

## Local development

`npx wrangler@4.171.1 dev` in `apps/proxy` runs the Worker at `http://localhost:8787` (with a local rate limiter). Start the web app against it with `VITE_JOB_RADAR_PROXY_URL=http://localhost:8787 npm run dev`.

## Running it on Node (self-hosted)

The same handler (`src/proxy.ts`) also runs as a plain Node server (`src/node.ts`), for a host that is not Cloudflare, behind a reverse proxy that ends TLS. Nothing about the rules changes: it is the Worker's code with a different front.

```sh
npm run build --workspace @job-radar/proxy
PORT=8787 ALLOWED_ORIGINS=https://jobs.example.com node apps/proxy/dist/node.js
```

For development without a build: `npm run dev:node --workspace @job-radar/proxy`.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | Port to listen on. |
| `HOST` | `127.0.0.1` | Address to bind. A container sets `0.0.0.0`. |
| `ALLOWED_ORIGINS` | none | Comma-separated extra origins besides `https://pmkdev.github.io` and local development: exact `https://host[:port]`, lower case, no path, no wildcard. A bad entry stops the start. (The Worker reads the same variable as a binding.) |
| `SAME_ORIGIN` | `0` | `1`: a request without `Origin` but with `Sec-Fetch-Site: same-origin` counts as the page's own, for a page whose web server forwards a path to the proxy. Then do not publish the proxy's port. See [the decision](../../docs/decisions/proxy-same-origin.md). |
| `TRUST_PROXY` | `0` | Number of reverse proxies in front (`1` or `true` for one). With `n`, the client for the rate limit is the `n`th entry from the right of `X-Forwarded-For`, the one your proxy appended. At `0` the header is ignored and clients are counted by their connection's address (behind a proxy that is the proxy itself, so everyone shares one limit). |

- **Rate limit**: 60 requests per client and minute, in memory (counts and window starts only, bounded to 10,000 clients, forgotten on restart). It has the interface of the Worker's binding; above the limit 429.
- **`GET /healthz`** answers 200 `ok` and never touches an upstream or the rate limiter.
- **Logging**: none for requests. A failure of the server itself prints its error name and code, never a message, URL, query, header or key. It starts with `job-radar proxy listening on <host>:<port>` and stops on `SIGTERM` and `SIGINT`.
- **Requests that are refused before the handler**: an absolute-form request target (400), a method that a web `Request` cannot hold (405) and header blocks above 8 KiB (431).

The tests (`npm test --workspace @job-radar/proxy`) run the proxy tests of the Worker against both runtimes: the handler called directly and the Node server over a real local HTTP connection, each against a fake upstream.

A pure nginx `location` was considered and not taken: it cannot enforce path normalization, header filtering, no redirects and the per-client limit as one rule set that the same tests check ([decision](../../docs/decisions/proxy-same-origin.md#alternatives-not-taken)).

## Adding a source

Add one entry to `UPSTREAMS` in [`src/upstreams.ts`](src/upstreams.ts) (host, API paths, the key header it may pass on) and the same source id and host to `PROXIED_HOSTS` in [`apps/web/src/proxy.ts`](../web/src/proxy.ts), with tests in both workspaces. A user's own key then stays in the browser's storage and passes through in its header, as the Bundesagentur's does.
