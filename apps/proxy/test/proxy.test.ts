import { baPlugin } from "@job-radar/sources/ba";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProxyEnv, RateLimiter } from "../src/proxy.js";
import { runtimes, type Runtime } from "./runtimes.js";

const PROXY = "https://proxy.example.invalid";
const PAGES = "https://pmkdev.github.io";
const KEY = "placeholder-key";
const SEARCH_PATH = "/rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs";
const SEARCH = `${PROXY}${SEARCH_PATH}?was=Backend&angebotsart=1&size=100&page=1`;
const BODY = '{"ergebnisliste":[],"maxErgebnisse":0}';

interface UpstreamCall {
  url: string;
  headers: Record<string, string>;
  redirect: RequestInit["redirect"];
}

/** A fake upstream that records what reaches it and answers with `respond`. */
function upstream(respond: () => Response = () => new Response(BODY, { status: 200, headers: { "content-type": "application/json" } })) {
  const calls: UpstreamCall[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), headers: Object.fromEntries(new Headers(init?.headers)), redirect: init?.redirect });
    return respond();
  };
  return { calls, fetch };
}

/** A rate limiter that lets `allowed` requests per key through and records the keys. */
function limiter(allowed = Number.POSITIVE_INFINITY): RateLimiter & { keys: string[] } {
  const keys: string[] = [];
  return {
    keys,
    limit: async ({ key }) => {
      keys.push(key);
      return { success: keys.filter((seen) => seen === key).length <= allowed };
    },
  };
}

function get(url: string, headers: Record<string, string> = {}): Request {
  return new Request(url, { headers: { origin: PAGES, "x-api-key": KEY, ...headers } });
}

/** Sends a request to the runtime against a fake upstream; `calls` is what reached the upstream. */
function sender(runtime: Runtime) {
  return async (request: Request, env: ProxyEnv = { RATE_LIMITER: limiter() }) => {
    const fake = upstream();
    const response = await runtime.handle(request, env, { fetch: fake.fetch });
    return { response, calls: fake.calls, text: await response.text() };
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** The same guarantees hold in both runtimes: the Worker's handler, and the Node server around it. */
describe.each(runtimes)("proxy on the $name runtime", (runtime) => {
  const send = sender(runtime);

  describe("proxy: what it forwards", () => {
    it("forwards a Bundesagentur search from the Pages app with its key and adds CORS for that origin", async () => {
      const { response, calls, text } = await send(get(SEARCH));

      expect(response.status).toBe(200);
      expect(text).toBe(BODY);
      expect(response.headers.get("access-control-allow-origin")).toBe(PAGES);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(calls).toEqual([
        {
          url: "https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?was=Backend&angebotsart=1&size=100&page=1",
          headers: { accept: "application/json", "user-agent": "job-radar-proxy", "x-api-key": KEY },
          redirect: "manual",
        },
      ]);
    });

    it("accepts the search and the job detail request the Bundesagentur plugin builds", async () => {
      const config = { searchTerms: ["Backend Entwickler"], settings: { maxAgeDays: 30 }, credentials: { "api-key": KEY } };
      const [search] = baPlugin.requests(config);
      // An invented posting, read by the plugin itself.
      const [job] = baPlugin.parse({ ergebnisliste: [{ referenznummer: "10000-1000000001-S", firma: "Example GmbH", stellenangebotsTitel: "Backend Engineer" }] }, {}).jobs;
      const detail = job && baPlugin.descriptionRequest?.(job, config);
      for (const request of [search, detail]) {
        if (!request) throw new Error("expected a request");
        const url = new URL(request.url);
        const { response, calls } = await send(get(`${PROXY}/${url.host}${url.pathname}${url.search}`, request.headers));
        expect(response.status).toBe(200);
        expect(calls.map(({ url: sent }) => sent)).toEqual([request.url]);
      }
    });

    it("passes the upstream's status on, so that a wrong key reads as the source's own answer", async () => {
      const fake = upstream(() => new Response("", { status: 401 }));
      const response = await runtime.handle(get(SEARCH), { RATE_LIMITER: limiter() }, { fetch: fake.fetch });
      expect(response.status).toBe(401);
      expect(response.headers.get("access-control-allow-origin")).toBe(PAGES);
    });

    it("allows local development servers", async () => {
      for (const origin of ["http://localhost:5173", "http://127.0.0.1:4173", "http://localhost"]) {
        const { response } = await send(get(SEARCH, { origin }));
        expect(response.headers.get("access-control-allow-origin")).toBe(origin);
      }
    });
  });

  describe("proxy: no open proxy", () => {
    it("rejects every host that is not on the allowlist, without contacting it", async () => {
      for (const path of ["/example.com/", "/rest.arbeitsagentur.de.example.com/jobboerse/jobsuche-service/pc/v6/jobs", "/api.example.invalid/pc/v6/jobs", "/"]) {
        const { response, calls } = await send(get(`${PROXY}${path}`));
        expect(response.status).toBe(403);
        expect(calls).toEqual([]);
      }
    });

    it("rejects other paths on an allowed host, also when they climb out of the API path or hide another host", async () => {
      const paths = [
        "/rest.arbeitsagentur.de/",
        "/rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs/../../../../other",
        "/rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs/%2e%2e/%2e%2e/other",
        "/rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobsextra",
        "/rest.arbeitsagentur.de//example.com/jobboerse/jobsuche-service/pc/v6/jobs",
        "/rest.arbeitsagentur.de@example.com/jobboerse/jobsuche-service/pc/v6/jobs",
        "/rest.arbeitsagentur.de:8443/jobboerse/jobsuche-service/pc/v6/jobs",
      ];
      for (const path of paths) {
        const { response, calls } = await send(get(`${PROXY}${path}`));
        expect([path, response.status]).toEqual([path, 403]);
        expect(calls).toEqual([]);
      }
    });

    it("rejects every method but GET (and the CORS preflight), without contacting the upstream", async () => {
      for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"]) {
        const { response, calls } = await send(new Request(SEARCH, { method, headers: { origin: PAGES } }));
        expect([method, response.status]).toEqual([method, 405]);
        expect(response.headers.get("allow")).toBe("GET, OPTIONS");
        expect(calls).toEqual([]);
      }
    });

    it("rejects requests from other sites or without an origin, with no CORS header", async () => {
      for (const origin of ["https://example.com", "https://pmkdev.github.io.example.com", "http://pmkdev.github.io", "http://localhost.example.com", "null"]) {
        const { response, calls } = await send(get(SEARCH, { origin }));
        expect([origin, response.status]).toEqual([origin, 403]);
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
        expect(calls).toEqual([]);
      }
      const { response } = await send(new Request(SEARCH));
      expect(response.status).toBe(403);
    });

    it("answers the preflight itself for GET with the allowed header, and refuses other methods and headers", async () => {
      const preflight = (method: string, headers: string) =>
        new Request(SEARCH, { method: "OPTIONS", headers: { origin: PAGES, "access-control-request-method": method, "access-control-request-headers": headers } });

      const allowed = await send(preflight("GET", "X-API-Key"));
      expect(allowed.response.status).toBe(204);
      expect(allowed.response.headers.get("access-control-allow-origin")).toBe(PAGES);
      expect(allowed.response.headers.get("access-control-allow-methods")).toBe("GET");
      expect(allowed.response.headers.get("access-control-allow-headers")).toBe("x-api-key");
      expect(allowed.calls).toEqual([]);

      for (const [method, headers] of [["POST", "x-api-key"], ["GET", "x-api-key, authorization"], ["GET", "cookie"]] as const) {
        const refused = await send(preflight(method, headers));
        expect(refused.response.status).toBe(403);
        expect(refused.calls).toEqual([]);
      }
    });

    it("passes on only the allowlisted request header: no cookies, credentials or client address", async () => {
      const { calls } = await send(
        get(SEARCH, { cookie: "session=placeholder", authorization: "Basic placeholder", "x-forwarded-for": "192.0.2.1", "cf-connecting-ip": "192.0.2.1", referer: `${PAGES}/job-radar/` }),
      );
      expect(Object.keys(calls[0]?.headers ?? {}).sort()).toEqual(["accept", "user-agent", "x-api-key"]);
    });

    it("does not follow or pass on a redirect", async () => {
      const fake = upstream(() => new Response(null, { status: 302, headers: { location: "https://example.com/" } }));
      const response = await runtime.handle(get(SEARCH), { RATE_LIMITER: limiter() }, { fetch: fake.fetch });
      expect(response.status).toBe(502);
      expect(response.headers.get("location")).toBeNull();
      expect(fake.calls).toHaveLength(1);
    });

    it("refuses requests above the rate limit per client, and refuses to forward without a rate limiter", async () => {
      const rate = limiter(2);
      const statuses: number[] = [];
      for (let i = 0; i < 3; i++) statuses.push((await send(get(SEARCH, { [runtime.clientHeader]: "192.0.2.7" }), { RATE_LIMITER: rate })).response.status);
      statuses.push((await send(get(SEARCH, { [runtime.clientHeader]: "192.0.2.8" }), { RATE_LIMITER: rate })).response.status);
      expect(statuses).toEqual([200, 200, 429, 200]);

      // The Node server always has its own limiter; only the Worker depends on a binding.
      if (runtime.name === "worker") {
        const { response, calls } = await send(get(SEARCH), {});
        expect(response.status).toBe(503);
        expect(calls).toEqual([]);
      }
    });
  });

  describe("proxy: origins a deployment adds", () => {
    const OWN = "https://jobs.example.invalid";

    it("refuses an origin that is not named, and allows it once it is, with CORS for exactly that origin", async () => {
      const refused = await send(get(SEARCH, { origin: OWN }));
      expect(refused.response.status).toBe(403);
      expect(refused.response.headers.get("access-control-allow-origin")).toBeNull();

      const fake = upstream();
      const response = await runtime.handle(get(SEARCH, { origin: OWN }), { RATE_LIMITER: limiter(), ALLOWED_ORIGINS: OWN }, { fetch: fake.fetch });
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBe(OWN);
      // The named origin does not open the others.
      const other = await runtime.handle(get(SEARCH, { origin: "https://other.example.invalid" }), { RATE_LIMITER: limiter(), ALLOWED_ORIGINS: OWN }, { fetch: fake.fetch });
      expect(other.status).toBe(403);
    });
  });

  describe("proxy: the page's own requests", () => {
    const own = (headers: Record<string, string> = {}) => new Request(SEARCH, { headers: { "x-api-key": KEY, ...headers } });

    it("answers a request without an origin with 403 unless the deployment trusts same-origin requests", async () => {
      const fake = upstream();
      for (const headers of [{}, { "sec-fetch-site": "same-origin" }]) {
        const response = await runtime.handle(own(headers), { RATE_LIMITER: limiter() }, { fetch: fake.fetch });
        expect(response.status).toBe(403);
      }
      expect(fake.calls).toEqual([]);
    });

    it("forwards a request marked same-origin when the deployment trusts it, with no CORS header", async () => {
      const fake = upstream();
      const response = await runtime.handle(own({ "sec-fetch-site": "same-origin" }), { RATE_LIMITER: limiter() }, { fetch: fake.fetch, sameOrigin: true });
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(fake.calls).toHaveLength(1);
    });

    it("still refuses what is not marked same-origin, a preflight and every other method, and keeps the allowlist", async () => {
      const fake = upstream();
      const options = { fetch: fake.fetch, sameOrigin: true };
      const statuses: number[] = [];
      for (const headers of [{}, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" }]) {
        statuses.push((await runtime.handle(own(headers), { RATE_LIMITER: limiter() }, options)).status);
      }
      expect(statuses).toEqual([403, 403, 403, 403]);

      const preflight = new Request(SEARCH, { method: "OPTIONS", headers: { "sec-fetch-site": "same-origin", "access-control-request-method": "GET" } });
      expect((await runtime.handle(preflight, { RATE_LIMITER: limiter() }, options)).status).toBe(405);
      const post = new Request(SEARCH, { method: "POST", headers: { "sec-fetch-site": "same-origin" } });
      expect((await runtime.handle(post, { RATE_LIMITER: limiter() }, options)).status).toBe(405);
      const elsewhere = new Request(`${PROXY}/example.com/`, { headers: { "sec-fetch-site": "same-origin" } });
      expect((await runtime.handle(elsewhere, { RATE_LIMITER: limiter() }, options)).status).toBe(403);
      expect(fake.calls).toEqual([]);
    });

    it("does not let the trust open an origin that is sent but not allowed", async () => {
      const response = await runtime.handle(get(SEARCH, { origin: "https://example.com", "sec-fetch-site": "same-origin" }), { RATE_LIMITER: limiter() }, { fetch: upstream().fetch, sameOrigin: true });
      expect(response.status).toBe(403);
    });
  });

  describe("proxy: keeps nothing", () => {
    it("marks every answer as not to be stored and passes on no upstream header but the content type", async () => {
      const fake = upstream(
        () => new Response(BODY, { status: 200, headers: { "content-type": "application/json", "set-cookie": "tracking=placeholder", "cache-control": "max-age=3600", server: "upstream" } }),
      );
      const response = await runtime.handle(get(SEARCH), { RATE_LIMITER: limiter() }, { fetch: fake.fetch });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(response.headers.get("server")).toBeNull();
      for (const request of [get(`${PROXY}/example.com/`), new Request(SEARCH, { method: "POST", headers: { origin: PAGES } })]) {
        expect((await send(request)).response.headers.get("cache-control")).toBe("no-store");
      }
    });

    it("logs nothing and never repeats the key, the URL or the search in an answer", async () => {
      const logged = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
      const failing = async () => {
        throw new Error(`failed ${SEARCH} ${KEY}`);
      };
      const answers = [
        await runtime.handle(get(SEARCH), { RATE_LIMITER: limiter() }, { fetch: failing }),
        await runtime.handle(get(`${PROXY}/example.com/?was=Backend`), { RATE_LIMITER: limiter() }),
        await runtime.handle(get(SEARCH), { RATE_LIMITER: limiter(0) }),
      ];
      expect(answers.map(({ status }) => status)).toEqual([502, 403, 429]);
      for (const answer of answers) {
        const text = await answer.text();
        for (const secret of [KEY, "Backend", "arbeitsagentur"]) expect(text).not.toContain(secret);
      }
      for (const spy of logged) expect(spy).not.toHaveBeenCalled();
    });
  });
});
