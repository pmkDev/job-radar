import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { JobRadarError, memoryCacheStore, runSources, type TransportRequest, type TransportResponse } from "@job-radar/core";
import { defaultPlugins, loadDescription } from "@job-radar/sources";
import { leverPlugin } from "@job-radar/sources/lever";

const boardText = readFileSync(new URL("./fixtures/lever-board.json", import.meta.url), "utf8");
const board = () => JSON.parse(boardText) as Record<string, unknown>[];
const company = { slug: "exampleco" };
const US = "https://api.lever.co/v0/postings/exampleco?mode=json";
const EU = "https://api.eu.lever.co/v0/postings/exampleco?mode=json";

describe("Lever plugin: parse", () => {
  it("turns every job of a board into a job summary", () => {
    const { jobs, dropped } = leverPlugin.parse(board(), { company });

    expect(dropped).toBe(0);
    expect(jobs).toEqual([
      {
        id: "lever:aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
        source: "lever",
        company: "exampleco",
        title: "Senior Example Engineer",
        department: "Engineering",
        team: "Platform",
        employmentType: "Full-time",
        locations: ["Example City", "Remote - Example Country"],
        workModel: "hybrid",
        remote: false,
        postedOn: "2026-10-26",
        url: "https://jobs.lever.co/exampleco/aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
        compensation: "EUR 80000–100000 per year",
        board: "exampleco",
      },
      {
        id: "lever:bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb",
        source: "lever",
        company: "exampleco",
        title: "Example Support Specialist",
        department: "Operations",
        team: "Support",
        employmentType: "Part-time",
        locations: ["Remote - Example Region"],
        workModel: "remote",
        remote: true,
        postedOn: "2026-07-25",
        url: "https://jobs.lever.co/exampleco/bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb",
        compensation: "Example pay note.",
        board: "exampleco",
      },
      {
        id: "lever:cccccccc-3333-4333-8333-cccccccccccc",
        source: "lever",
        company: "exampleco",
        title: "Example Site Technician",
        department: "Operations",
        team: "Site",
        employmentType: "Full-time",
        locations: ["Example Town"],
        workModel: "unknown",
        remote: false,
        postedOn: "2026-09-21",
        url: "https://jobs.lever.co/exampleco/cccccccc-3333-4333-8333-cccccccccccc",
        board: "exampleco",
      },
    ]);
  });

  it("names the company by its configured name when there is one", () => {
    const [job] = leverPlugin.parse(board(), { company: { slug: "exampleco", name: "Example Company" } }).jobs;
    expect(job).toMatchObject({ company: "Example Company", board: "exampleco" });
  });

  it("leaves out the jobs it cannot read, counts them and keeps the rest of the board", () => {
    const [first, second, third] = board();
    const { text: _dropped, ...withoutTitle } = first ?? {};
    const { jobs, dropped } = leverPlugin.parse([withoutTitle, second, "not a job", third], { company });
    expect(jobs.map((job) => job.title)).toEqual(["Example Support Specialist", "Example Site Technician"]);
    expect(dropped).toBe(2);
  });

  it("keeps the interval of a pay that is not per period", () => {
    const [first] = board();
    const salaryRange = { min: 5, max: 5, currency: "USD", interval: "one-time-bonus" };
    const [job] = leverPlugin.parse([{ ...first, salaryRange }], { company }).jobs;
    expect(job?.compensation).toBe("USD 5 (one-time-bonus)");
  });

  it("accepts an empty board", () => {
    expect(leverPlugin.parse([], { company })).toEqual({ jobs: [], dropped: 0 });
  });

  it.each([
    ["a body that is no list", { ok: false, error: "Document not found" }],
    ["a text body", "maintenance"],
  ])("rejects %s with UNEXPECTED_RESPONSE", (_label, body) => {
    expect(() => leverPlugin.parse(body, { company })).toThrow(
      expect.objectContaining({ code: "UNEXPECTED_RESPONSE" }) as JobRadarError,
    );
  });
});

describe("Lever plugin: parseDescription", () => {
  it("joins description, list sections and closing text from the board listing", () => {
    const [job] = leverPlugin.parse(board(), { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(leverPlugin.parseDescription?.(board(), job)).toBe(
      "Example text about the role.\n\nRequirements\n• Example requirement one.\n• Example & requirement two.\n\n" +
        "Benefits\n• Example benefit.\n\nExample closing words.",
    );
  });

  it("returns just the description of a job without lists", () => {
    const [, job] = leverPlugin.parse(board(), { company }).jobs;
    if (!job) throw new Error("fixture has no second job");
    expect(leverPlugin.parseDescription?.(board(), job)).toBe("Example text without lists.");
  });

  it("decodes numeric references and keeps ones that are no character", () => {
    const [first] = board();
    const [job] = leverPlugin.parse(board(), { company }).jobs;
    if (!first || !job) throw new Error("fixture has no job");
    const changed = [{ ...first, lists: [{ text: "Notes", content: "<li>it&#x27;s &#39;fine&#39; &#99999999; &#xD800;</li>" }], additionalPlain: "" }];
    expect(leverPlugin.parseDescription?.(changed, job)).toBe("Example text about the role.\n\nNotes\n• it's 'fine' &#99999999; &#xD800;");
  });

  it("returns undefined when the job is no longer on the board", () => {
    const [job] = leverPlugin.parse(board(), { company }).jobs;
    if (!job) throw new Error("fixture has no job");
    expect(leverPlugin.parseDescription?.([], job)).toBeUndefined();
  });
});

describe("Lever plugin: posting URLs", () => {
  it.each([
    ["https://jobs.lever.co/exampleco/aaaaaaaa-1111", "exampleco", "aaaaaaaa-1111"],
    ["https://jobs.lever.co/exampleco/aaaaaaaa-1111/apply?lever-source=x#top", "exampleco", "aaaaaaaa-1111"],
    ["https://jobs.eu.lever.co/exampleco/aaaaaaaa-1111", "exampleco", "aaaaaaaa-1111"],
  ])("recognizes %s", (url, slug, nativeId) => {
    expect(leverPlugin.postingFromUrl?.(new URL(url))).toEqual({ company: { slug }, nativeId });
  });

  it.each(["https://jobs.lever.co/exampleco", "https://jobs.lever.co/", "https://example.com/exampleco/a1", "https://jobs.lever.co/%E0%A4%A/x"])(
    "does not claim %s",
    (url) => {
      expect(leverPlugin.postingFromUrl?.(new URL(url))).toBeUndefined();
    },
  );
});

describe("Lever through the runner", () => {
  const ok = (text: string, headers: Record<string, string> = {}): TransportResponse => ({ status: 200, text, headers, bytes: text.length });
  const missing: TransportResponse = { status: 404, text: '{"ok":false,"error":"Document not found"}', headers: {}, bytes: 40 };

  function server(answer: (request: TransportRequest) => TransportResponse) {
    const requests: TransportRequest[] = [];
    const transport = async (request: TransportRequest) => {
      requests.push(request);
      return answer(request);
    };
    return Object.assign(transport, { requests });
  }

  it("is registered, and asks the US host first", async () => {
    expect(defaultPlugins.map((plugin) => plugin.id)).toContain("lever");
    const serving = server((request) => (request.url === US ? ok(boardText) : missing));
    const radar = await runSources([leverPlugin], { lever: { companies: [company] } }, serving);
    expect(radar.sources[0]).toMatchObject({ state: "ok", jobs: 3 });
    expect(serving.requests.map((request) => request.url)).toEqual([US]);
  });

  it("falls back to the EU host when the US host does not know the board", async () => {
    const serving = server((request) => (request.url === EU ? ok(boardText) : missing));
    const radar = await runSources([leverPlugin], { lever: { companies: [company] } }, serving);
    expect(radar.sources[0]).toMatchObject({ state: "ok", jobs: 3 });
    expect(serving.requests.map((request) => request.url)).toEqual([US, EU]);
  });

  it("reports BOARD_NOT_FOUND when neither host knows the board", async () => {
    const serving = server(() => missing);
    const radar = await runSources([leverPlugin], { lever: { companies: [company] } }, serving);
    expect(radar.sources[0]?.state).not.toBe("ok");
    expect(JSON.stringify(radar.sources[0])).toContain("BOARD_NOT_FOUND");
  });

  it("revalidates with the ETag and keeps the jobs and texts on a 304", async () => {
    const serving = server((request) =>
      request.validators?.etag === 'W/"v1"' ? { status: 304, text: "", headers: {}, bytes: 0 } : ok(boardText, { etag: 'W/"v1"' }),
    );
    const cache = { store: memoryCacheStore(), mode: "force" as const };
    await runSources([leverPlugin], { lever: { companies: [company] } }, serving, { cache });
    const second = await runSources([leverPlugin], { lever: { companies: [company] } }, serving, { cache });

    expect(serving.requests.map((request) => request.validators?.etag)).toEqual([undefined, 'W/"v1"']);
    expect(second.sources[0]).toMatchObject({ state: "ok", jobs: 3, pages: { unchanged: 1 } });
    const text = await loadDescription(second.jobs[1]!, { transport: serving, cache });
    expect(text).toBe("Example text without lists.");
  });
});
