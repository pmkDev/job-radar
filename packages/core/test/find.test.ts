import { describe, expect, it } from "vitest";
import {
  findCompany,
  jobSummary,
  type SourcePlugin,
  type Transport,
  type TransportRequest,
} from "@job-radar/core";

/** Answers by exact URL; unknown URLs get 404. Records every request. */
function fakeTransport(routes: Record<string, unknown>) {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    requests.push(request);
    if (!(request.url in routes)) return { status: 404, text: "", headers: {}, bytes: 0 };
    const text = JSON.stringify(routes[request.url]);
    return { status: 200, text, headers: {}, bytes: text.length };
  };
  return { transport, requests };
}

/**
 * An invented board system on `<id>.test/<slug>` that answers `{ titles: string[] }`; its board
 * URLs are `https://<id>.test/<slug>`.
 */
function boardPlugin(id: string, overrides: Partial<SourcePlugin> = {}): SourcePlugin {
  return {
    id,
    label: id.toUpperCase(),
    kind: "board",
    site: `https://${id}.test`,
    format: "json",
    official: true,
    terms: { url: `https://${id}.test/terms` },
    credentials: [],
    board: {
      fromUrl: (url) => {
        const [slug] = url.pathname.split("/").filter(Boolean);
        return url.hostname === `${id}.test` && slug ? { slug } : undefined;
      },
      caseInsensitive: true,
      slugHint: `the part after ${id}.test/`,
    },
    requests: ({ companies = [] }) =>
      companies.map((company) => ({ url: `https://api.${id}.test/${company.slug}`, label: company.slug, context: { company } })),
    parse(body, context) {
      const slug = context.company?.slug ?? "";
      const titles = (body as { titles: string[] }).titles;
      return {
        jobs: titles.map((title) => jobSummary({ source: id, nativeId: `${slug}-${title}`, company: slug, title, url: `https://${id}.test/${slug}/${title}` })),
      };
    },
    ...overrides,
  };
}

const titles = (count: number) => ({ titles: Array.from({ length: count }, (_, index) => `job ${index + 1}`) });

describe("findCompany", () => {
  it("resolves a board URL directly with one request", async () => {
    const { transport, requests } = fakeTransport({ "https://api.alpha.test/exampleco": titles(3) });
    const result = await findCompany("https://alpha.test/exampleco", {
      plugins: [boardPlugin("alpha"), boardPlugin("beta")],
      transport,
    });
    expect(result.boards).toEqual([{ system: "alpha", label: "ALPHA", slug: "exampleco", name: "exampleco", jobs: 3 }]);
    expect(requests.map(({ url }) => url)).toEqual(["https://api.alpha.test/exampleco"]);
  });

  it("finds a name on several systems, ignores misses and sorts by job count", async () => {
    const { transport } = fakeTransport({
      "https://api.alpha.test/example-co": titles(2),
      "https://api.beta.test/exampleco": titles(5),
      "https://api.gamma.test/example-co": titles(9),
    });
    const result = await findCompany("Example Co GmbH", {
      plugins: [boardPlugin("alpha"), boardPlugin("beta"), boardPlugin("gamma"), boardPlugin("delta")],
      transport,
    });
    expect(result.boards.map(({ system, slug, jobs }) => ({ system, slug, jobs }))).toEqual([
      { system: "gamma", slug: "example-co", jobs: 9 },
      { system: "beta", slug: "exampleco", jobs: 5 },
      { system: "alpha", slug: "example-co", jobs: 2 },
    ]);
    expect(result.failures).toEqual([]);
  });

  it("does not report a board without open jobs", async () => {
    const { transport } = fakeTransport({ "https://api.alpha.test/exampleco": titles(0) });
    const result = await findCompany("exampleco", { plugins: [boardPlugin("alpha")], transport });
    expect(result.boards).toEqual([]);
  });

  it("probes a slug in lower case only where the system ignores case, and as typed where it does not", async () => {
    const { transport, requests } = fakeTransport({ "https://api.beta.test/ExampleCo": titles(4) });
    const result = await findCompany("ExampleCo", {
      plugins: [boardPlugin("alpha"), boardPlugin("beta", { board: { ...boardPlugin("beta").board!, caseInsensitive: false } })],
      transport,
    });
    expect(result.boards.map(({ system, slug }) => `${system} ${slug}`)).toEqual(["beta ExampleCo"]);
    expect(requests.map(({ url }) => url).sort()).toEqual([
      "https://api.alpha.test/exampleco",
      "https://api.beta.test/ExampleCo",
      "https://api.beta.test/exampleco",
    ]);
  });

  it("recognizes a posting URL as its board", async () => {
    const { transport } = fakeTransport({ "https://api.alpha.test/exampleco": titles(1) });
    const alpha = boardPlugin("alpha", {
      board: { fromUrl: () => undefined, caseInsensitive: true, slugHint: "" },
      postingFromUrl: (url) => ({ company: { slug: url.pathname.split("/")[1] ?? "" }, nativeId: "1" }),
    });
    const result = await findCompany("https://alpha.test/exampleco/12345", { plugins: [alpha], transport });
    expect(result.boards.map(({ slug }) => slug)).toEqual(["exampleco"]);
  });

  it("reports a probe that fails and still returns the other boards", async () => {
    const transport: Transport = async (request) => {
      if (request.url.includes("beta")) throw new Error("connection reset");
      const text = JSON.stringify(titles(2));
      return request.url.endsWith("/exampleco") ? { status: 200, text, headers: {}, bytes: text.length } : { status: 404, text: "", headers: {}, bytes: 0 };
    };
    const result = await findCompany("exampleco", { plugins: [boardPlugin("alpha"), boardPlugin("beta")], transport });
    expect(result.boards.map(({ system }) => system)).toEqual(["alpha"]);
    expect(result.failures).toEqual([expect.objectContaining({ system: "beta", slug: "exampleco", code: "NETWORK" })]);
  });

  it("counts jobs the way the system says when its first page holds only some of them", async () => {
    const { transport } = fakeTransport({ "https://api.alpha.test/exampleco": { titles: ["one"], total: 250 } });
    const alpha = boardPlugin("alpha");
    const result = await findCompany("exampleco", {
      plugins: [{ ...alpha, board: { ...alpha.board!, countJobs: (body) => (body as { total: number }).total } }],
      transport,
    });
    expect(result.boards.map(({ jobs }) => jobs)).toEqual([250]);
  });

  it("uses the company name a board states", async () => {
    const { transport } = fakeTransport({ "https://api.alpha.test/exampleco": titles(1) });
    const alpha = boardPlugin("alpha", {
      parse: (_body, context) => ({
        jobs: [jobSummary({ source: "alpha", nativeId: "1", company: "Example Co Ltd", title: "Engineer", url: `https://alpha.test/${context.company?.slug}/1` })],
      }),
    });
    const result = await findCompany("exampleco", { plugins: [alpha], transport });
    expect(result.boards[0]).toMatchObject({ slug: "exampleco", name: "Example Co Ltd" });
  });

  it("never has more probes in flight than the limit and sends a bounded number of requests", async () => {
    let active = 0;
    let peak = 0;
    let sent = 0;
    const transport: Transport = async () => {
      sent++;
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
      return { status: 404, text: "", headers: {}, bytes: 0 };
    };
    const plugins = Array.from({ length: 10 }, (_, index) => boardPlugin(`system${index}`));
    await findCompany("A Very Long Company Name Inc", { plugins, transport });
    expect(peak).toBeLessThanOrEqual(4);
    expect(sent).toBeLessThanOrEqual(plugins.length * 2);
  });

  it("only asks board systems that support finding", async () => {
    const { transport, requests } = fakeTransport({});
    const aggregator = boardPlugin("agg", { kind: "aggregator" });
    const { board: _none, ...unsupported } = boardPlugin("plain");
    await findCompany("exampleco", { plugins: [aggregator, unsupported], transport });
    expect(requests).toEqual([]);
  });

  it("rejects a URL no system recognizes and an empty query", async () => {
    const { transport } = fakeTransport({});
    await expect(findCompany("https://elsewhere.test/careers", { plugins: [boardPlugin("alpha")], transport })).rejects.toMatchObject({
      code: "UNSUPPORTED_URL",
    });
    await expect(findCompany("  ", { plugins: [boardPlugin("alpha")], transport })).rejects.toMatchObject({ code: "INVALID_OPTION" });
    await expect(findCompany("&&&", { plugins: [boardPlugin("alpha")], transport })).rejects.toMatchObject({ code: "INVALID_OPTION" });
  });

  it("does not probe a slug the system says it cannot run", async () => {
    const { transport, requests } = fakeTransport({ "https://api.alpha.test/blocked": titles(1) });
    const alpha = boardPlugin("alpha", { skip: ({ companies = [] }) => (companies.some(({ slug }) => slug === "blocked") ? "not a slug" : undefined) });
    const result = await findCompany("blocked", { plugins: [alpha], transport });
    expect(result).toEqual({ boards: [], failures: [] });
    expect(requests).toEqual([]);
  });

  it("keeps a word of the name that looks like a legal form unless it ends the name", async () => {
    const { transport, requests } = fakeTransport({});
    await findCompany("SE Ranking", { plugins: [boardPlugin("alpha")], transport });
    expect(requests.map(({ url }) => url).sort()).toEqual(["https://api.alpha.test/se-ranking", "https://api.alpha.test/seranking"]);
  });

  it("spells umlauts and other accented letters the way slugs do, whatever their Unicode form", async () => {
    const { transport, requests } = fakeTransport({});
    await findCompany("Mu\u0308ller Bau", { plugins: [boardPlugin("alpha")], transport });
    await findCompany("Bjørn Straße", { plugins: [boardPlugin("alpha")], transport });
    expect(requests.map(({ url }) => url.slice("https://api.alpha.test/".length))).toEqual([
      "mueller-bau", "muellerbau", "bjorn-strasse", "bjornstrasse",
    ]);
  });

  it("takes a board address without a scheme as a URL", async () => {
    const { transport, requests } = fakeTransport({ "https://api.alpha.test/exampleco": titles(2) });
    const result = await findCompany("alpha.test/exampleco", { plugins: [boardPlugin("alpha"), boardPlugin("beta")], transport });
    expect(result.boards.map(({ slug, jobs }) => `${slug} ${jobs}`)).toEqual(["exampleco 2"]);
    expect(requests).toHaveLength(1);
    await expect(findCompany("example.org/careers", { plugins: [boardPlugin("alpha")], transport })).rejects.toMatchObject({ code: "UNSUPPORTED_URL" });
  });

  it("tries a dotted name that is no board address as a slug", async () => {
    const { transport } = fakeTransport({ "https://api.alpha.test/acme.io": titles(2) });
    const result = await findCompany("acme.io", { plugins: [boardPlugin("alpha")], transport });
    expect(result.boards.map(({ slug, jobs }) => `${slug} ${jobs}`)).toEqual(["acme.io 2"]);
  });

  it("tries a multi-word name run together as typed where the system is case-sensitive", async () => {
    const { transport, requests } = fakeTransport({ "https://api.beta.test/BoschGroup": titles(4) });
    const beta = boardPlugin("beta");
    const result = await findCompany("Bosch Group", {
      plugins: [boardPlugin("alpha"), { ...beta, board: { ...beta.board!, caseInsensitive: false } }],
      transport,
    });
    expect(result.boards.map(({ system, slug }) => `${system} ${slug}`)).toEqual(["beta BoschGroup"]);
    expect(requests.map(({ url }) => url).filter((url) => url.includes("alpha"))).toEqual([
      "https://api.alpha.test/bosch-group",
      "https://api.alpha.test/boschgroup",
    ]);
  });

  it("names a board after the company most of its jobs state", async () => {
    const { transport } = fakeTransport({ "https://api.alpha.test/exampleco": titles(3) });
    const names = ["Partner Ltd", "Example Co", "Example Co"];
    const alpha = boardPlugin("alpha", {
      parse: () => ({
        jobs: names.map((company, index) => jobSummary({ source: "alpha", nativeId: String(index), company, title: "Engineer", url: `https://alpha.test/exampleco/${index}` })),
      }),
    });
    const result = await findCompany("exampleco", { plugins: [alpha], transport });
    expect(result.boards[0]?.name).toBe("Example Co");
  });

  it("reports a board whose entries cannot all be read, not a miss", async () => {
    const { transport } = fakeTransport({ "https://api.alpha.test/exampleco": titles(1) });
    const alpha = boardPlugin("alpha", { parse: () => ({ jobs: [], dropped: 4 }) });
    const result = await findCompany("exampleco", { plugins: [alpha], transport });
    expect(result.boards).toEqual([]);
    expect(result.failures).toEqual([expect.objectContaining({ system: "alpha", slug: "exampleco", code: "UNEXPECTED_RESPONSE" })]);
  });

  it("lists failed probes in the order of the systems, whatever answers first", async () => {
    const transport: Transport = async (request) => {
      await new Promise((resolve) => setTimeout(resolve, request.url.includes("alpha") ? 5 : 0));
      throw new Error("down");
    };
    const result = await findCompany("exampleco", { plugins: [boardPlugin("alpha"), boardPlugin("beta")], transport });
    expect(result.failures.map(({ system }) => system)).toEqual(["alpha", "beta"]);
  });
});
