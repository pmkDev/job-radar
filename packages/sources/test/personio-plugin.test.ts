import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { memoryCacheStore, runSources, type JobSummary, type TransportRequest, type TransportResponse } from "@job-radar/core";
import { defaultPlugins, loadDescription } from "@job-radar/sources";
import { personioPlugin } from "@job-radar/sources/personio";

const feed = readFileSync(new URL("./fixtures/personio-feed.xml", import.meta.url), "utf8");
const company = { slug: "exampleco" };
const DE = "https://exampleco.jobs.personio.de/xml";
const COM = "https://exampleco.jobs.personio.com/xml";

function jobsOf(body: string, name?: string): JobSummary[] {
  return personioPlugin.parse(body, { company: name ? { slug: "exampleco", name } : company }).jobs;
}

describe("Personio plugin: parse", () => {
  it("turns every readable position into a job summary and counts the unreadable one", () => {
    const { jobs, dropped } = personioPlugin.parse(feed, { company });

    expect(dropped).toBe(1);
    expect(jobs).toEqual([
      {
        id: "personio:1000001",
        source: "personio",
        company: "Example Company GmbH",
        title: "Senior Example Engineer (m/f/d)",
        department: "Engineering",
        team: "Experienced",
        employmentType: "permanent, full-time",
        locations: ["Example City", "Example Town"],
        workModel: "unknown",
        remote: false,
        postedOn: "2026-10-26",
        url: "https://exampleco.jobs.personio.de/job/1000001",
        compensation: "EUR 70000–90000 (yearly)",
        board: "exampleco",
      },
      {
        id: "personio:1000002",
        source: "personio",
        company: "exampleco",
        title: "Example Support Specialist - Remote",
        department: "Support",
        employmentType: "permanent, part-time",
        locations: ["Example Region"],
        workModel: "remote",
        remote: true,
        postedOn: "2026-07-25",
        url: "https://exampleco.jobs.personio.de/job/1000002",
        board: "exampleco",
      },
      {
        id: "personio:1000003",
        source: "personio",
        company: "exampleco",
        title: "Example Site Technician",
        department: "Operations",
        employmentType: "intern, full-time",
        locations: ["Example Town"],
        workModel: "unknown",
        remote: false,
        postedOn: "2026-09-21",
        url: "https://exampleco.jobs.personio.de/job/1000003",
        board: "exampleco",
      },
    ]);
  });

  it("names the company by its configured name when there is one", () => {
    expect(jobsOf(feed, "Example Company")[0]).toMatchObject({ company: "Example Company" });
  });

  it("detects home office in an office name", () => {
    const body = feed.replace("<office>Example Region</office>", "<office>Homeoffice</office>");
    expect(jobsOf(body)[1]).toMatchObject({ remote: true, workModel: "remote" });
  });

  it("builds the posting URL on a full-host slug", () => {
    const { jobs } = personioPlugin.parse(feed, { company: { slug: "exampleco.jobs.personio.com" } });
    expect(jobs[2]?.url).toBe("https://exampleco.jobs.personio.com/job/1000003");
  });

  it("does not show an empty salary field as 0 and falls back to the slug for an empty subcompany", () => {
    const body = feed
      .replace("<min>70000.00</min>", "<min></min>")
      .replace("<subcompany>Example Company GmbH</subcompany>", "<subcompany/>");
    expect(jobsOf(body)[0]).toMatchObject({ compensation: "EUR 90000 (yearly)", company: "exampleco" });
    expect(jobsOf(body.replace("<max>90000.00</max>", "<max/>"))[0]?.compensation).toBeUndefined();
  });

  it("accepts a feed without positions", () => {
    expect(personioPlugin.parse("<workzag-jobs></workzag-jobs>", { company })).toEqual({ jobs: [], dropped: 0 });
  });

  it.each([
    ["an HTML error page", "<html><body><h1>Page Not Found</h1></body></html>"],
    ["another XML document", "<jobs><job/></jobs>"],
    ["text that is no XML", "maintenance"],
    ["a body that is no text", { jobs: [] }],
  ])("rejects %s with UNEXPECTED_RESPONSE", (_label, body) => {
    expect(() => personioPlugin.parse(body, { company })).toThrow(expect.objectContaining({ code: "UNEXPECTED_RESPONSE" }));
  });
});

describe("Personio plugin: parseDescription", () => {
  it("joins the named description parts as plain text", () => {
    const [job] = jobsOf(feed);
    expect(personioPlugin.parseDescription?.(feed, job!)).toBe(
      "About the role\nExample text about the role & the team.\n• First example task\n• Second example task\n\n" +
        "What we offer\nExample benefit.\nAnother example benefit.",
    );
  });

  it("returns an empty text for a job without description parts", () => {
    const job = jobsOf(feed)[2]!;
    expect(personioPlugin.parseDescription?.(feed, job)).toBe("");
  });

  it("keeps no state between calls: texts of two feeds in turn do not mix", () => {
    const [first, second] = jobsOf(feed);
    const other = feed.replace("Example text about the role", "Other text");
    const read = (body: string, job: JobSummary) => personioPlugin.parseDescription?.(body, job);
    const before = read(feed, first!);
    expect(read(other, first!)).toContain("Other text & the team.");
    expect(read("<workzag-jobs></workzag-jobs>", second!)).toBeUndefined();
    expect(read(feed, first!)).toBe(before);
    expect(read(feed, second!)).toBe("Your tasks\nExample support work.");
  });

  it("returns undefined when the job is no longer in the feed", () => {
    const job = jobsOf(feed)[0]!;
    expect(personioPlugin.parseDescription?.("<workzag-jobs></workzag-jobs>", job)).toBeUndefined();
  });
});

describe("Personio plugin: posting URLs", () => {
  it.each([
    ["https://exampleco.jobs.personio.de/job/1000001", "exampleco", "1000001"],
    ["https://ExampleCo.jobs.personio.com/job/1000001?language=en#apply", "exampleco.jobs.personio.com", "1000001"],
  ])("recognizes %s", (url, slug, nativeId) => {
    expect(personioPlugin.postingFromUrl?.(new URL(url))).toEqual({ company: { slug }, nativeId });
  });

  it.each([
    "https://exampleco.jobs.personio.de/",
    "https://exampleco.jobs.personio.de/xml",
    "https://exampleco.jobs.personio.de/job/%E0%A4%A",
    "https://exampleco.app.personio.com/job/1",
    "https://example.com/job/1",
  ])("does not claim %s", (url) => {
    expect(personioPlugin.postingFromUrl?.(new URL(url))).toBeUndefined();
  });
});

describe("Personio plugin: declaration", () => {
  it("is an XML board with CORS, a terms link and no credentials", () => {
    expect(personioPlugin).toMatchObject({ id: "personio", kind: "board", format: "xml", credentials: [] });
    expect(personioPlugin.cors).not.toBe(false);
    expect(personioPlugin.terms.url).toMatch(/^https:\/\//);
  });

  it("refuses a slug that names another host", () => {
    expect(personioPlugin.skip?.({ companies: [{ slug: "internal.corp.example" }] })).toContain("no Personio board");
    expect(personioPlugin.skip?.({ companies: [company, { slug: "exampleco.jobs.personio.com" }] })).toBeUndefined();
  });

  it("asks the .de host and falls back to .com; a full host has no fallback", () => {
    const [plain, full] = personioPlugin.requests({ companies: [company, { slug: "exampleco.jobs.personio.com" }] });
    expect(plain).toMatchObject({ url: DE, fallbacks: [COM], label: "exampleco" });
    expect(full).toMatchObject({ url: "https://exampleco.jobs.personio.com/xml", fallbacks: [] });
  });
});

describe("Personio through the runner", () => {
  const ok = (text: string, headers: Record<string, string> = {}): TransportResponse => ({ status: 200, text, headers, bytes: text.length });
  const missing: TransportResponse = { status: 404, text: "<html>Page Not Found</html>", headers: {}, bytes: 27 };

  function server(answer: (request: TransportRequest) => TransportResponse) {
    const requests: TransportRequest[] = [];
    const transport = async (request: TransportRequest) => {
      requests.push(request);
      return answer(request);
    };
    return Object.assign(transport, { requests });
  }

  it("is registered and loads a board", async () => {
    expect(defaultPlugins.map((plugin) => plugin.id)).toContain("personio");
    const serving = server(() => ok(feed));
    const radar = await runSources([personioPlugin], { personio: { companies: [company] } }, serving);
    expect(radar.sources[0]).toMatchObject({ state: "ok", jobs: 3, dropped: 1 });
  });

  it("falls back to the .com host when the .de host does not know the board", async () => {
    const serving = server((request) => (request.url === COM ? ok(feed) : missing));
    const radar = await runSources([personioPlugin], { personio: { companies: [company] } }, serving);
    expect(radar.sources[0]).toMatchObject({ state: "ok", jobs: 3 });
    expect(serving.requests.map((request) => request.url)).toEqual([DE, COM]);
  });

  it("revalidates with the ETag and keeps the jobs and texts on a 304", async () => {
    const serving = server((request) =>
      request.validators?.etag === '"v1"' ? { status: 304, text: "", headers: {}, bytes: 0 } : ok(feed, { etag: '"v1"' }),
    );
    const cache = { store: memoryCacheStore(), mode: "force" as const };
    await runSources([personioPlugin], { personio: { companies: [company] } }, serving, { cache });
    const second = await runSources([personioPlugin], { personio: { companies: [company] } }, serving, { cache });

    expect(serving.requests.map((request) => request.validators?.etag)).toEqual([undefined, '"v1"']);
    expect(second.sources[0]).toMatchObject({ state: "ok", jobs: 3, pages: { unchanged: 1 } });
    const text = await loadDescription(second.jobs[1]!, { transport: serving, cache });
    expect(text).toBe("Your tasks\nExample support work.");
  });
});
