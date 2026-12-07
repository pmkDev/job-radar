# @job-radar/proxy

A minimal Cloudflare Worker that lets the web app call job APIs without CORS from the browser. First and only upstream: the Bundesagentur für Arbeit's Jobsuche API (`rest.arbeitsagentur.de`). The rules it follows are decision 12 of the [spec](../../docs/spec/monorepo-multi-source-radar.md).

## What it does

The web app sends a proxied request as `GET <proxy>/<host>/<path>?<query>`. The Worker forwards it to `https://<host>/<path>?<query>` and streams the answer back with its status and content type, plus CORS headers for the calling origin.

- **Allowlist only**: one host (`rest.arbeitsagentur.de`), its search (`/jobboerse/jobsuche-service/pc/v6/jobs`) and job detail (`/jobboerse/jobsuche-service/pc/v4/jobdetails/<id>`) paths, and one request header (`X-API-Key`). Every other host, path (also after `..` or encoded tricks) and header is refused or dropped; cookies, credentials and the client address never reach the upstream. Redirects are not followed.
- **GET only**: every other method gets 405. The CORS preflight (`OPTIONS`) for a GET with `X-API-Key` is answered by the Worker and never forwarded.
- **Origins**: `https://pmkdev.github.io` (the Pages app) and local development servers (`http://localhost` and `http://127.0.0.1`, any port). A request without one of them gets 403 and no CORS header.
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

## Adding a source

Add one entry to `UPSTREAMS` in [`src/upstreams.ts`](src/upstreams.ts) (host, API paths, the key header it may pass on) and the same source id and host to `PROXIED_HOSTS` in [`apps/web/src/proxy.ts`](../web/src/proxy.ts), with tests in both workspaces. A user's own key then stays in the browser's storage and passes through in its header, as the Bundesagentur's does.
