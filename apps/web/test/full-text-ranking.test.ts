import { JobRadarError, memoryCacheStore, rankJobs, type ProfileVariant, type Transport, type TransportRequest } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { jobTexts } from "../src/full-text.js";
import { loadRadar, type LoadRadarOptions } from "../src/radar.js";
import { boardBody, fakeBoard } from "./support/fake-plugins.js";

/** Invented postings and texts only. */
const ENGLISH =
  "We are looking for a person to join our team and build the platform with us. You will be responsible for the operation of the services and work closely with the product team. We offer an open environment and a lot of room for your own ideas.";
const GERMAN =
  "Wir suchen eine Person für unser Team, die mit uns die Plattform weiterentwickelt. Du bist verantwortlich für den Betrieb der Dienste und arbeitest eng mit dem Produktteam zusammen. Wir bieten dir ein offenes Umfeld und viel Raum für eigene Ideen.";

const texts: Record<string, string> = { d1: ENGLISH, d2: GERMAN };

/** A board whose full texts need one request per job. */
const board = fakeBoard("fakeboard", "Fake Board", {
  descriptionRequest: (job) => ({ url: `https://fakeboard.invalid/text/${job.id.split(":")[1] ?? ""}` }),
  parseDescription: (body) => (typeof body === "object" && body !== null && "text" in body && typeof body.text === "string" ? body.text : undefined),
});

function fakeTransport(): { transport: Transport; sent: TransportRequest[] } {
  const sent: TransportRequest[] = [];
  const transport: Transport = async (request) => {
    sent.push(request);
    const id = request.url.split("/").pop() ?? "";
    const body = request.url.includes("/text/") ? (texts[id] === undefined ? undefined : JSON.stringify({ text: texts[id] })) : listing;
    return body === undefined ? { status: 404, text: "", headers: {}, bytes: 0 } : { status: 200, text: body, headers: {}, bytes: body.length };
  };
  return { transport, sent };
}

const listing = boardBody([
  { id: "d1", title: "Backend Engineer", locations: ["Berlin"], workplace: "Hybrid" },
  { id: "d2", title: "Platform Engineer", locations: ["Berlin"], workplace: "Hybrid" },
  { id: "d3", title: "Data Engineer", locations: ["Berlin"], workplace: "Hybrid" },
]);

const variant: ProfileVariant = {
  id: "web-variant",
  label: "Web",
  targetRole: "Engineer",
  rolePresets: [],
  skillWeights: [],
  conditions: { languagesOfWork: ["de"] },
  factIds: [],
};

describe("ranking with the web app's full-text loading", () => {
  it("loads the missing texts through the description loading and its cache", async () => {
    const { transport, sent } = fakeTransport();
    const options: LoadRadarOptions = { plugins: [board], companies: [{ system: "fakeboard", slug: "acme" }], transport, cache: { store: memoryCacheStore() } };
    const loaded = jobTexts();
    const view = await loaded.load(options, loadRadar);
    const jobs = [...(view.summaries?.values() ?? [])];
    expect(jobs).toHaveLength(3);

    const result = await rankJobs(jobs, variant, { fullText: { load: loaded.rankText } });
    // d1 is English and drops out; d2 is German; d3 has no posting on the board (any more), so it is kept and flagged as replaced.
    expect(result.jobs.map((ranked) => [ranked.job.id, ranked.textMissing])).toEqual([
      ["fakeboard:d2", undefined],
      ["fakeboard:d3", "replaced"],
    ]);
    expect(result.stages[1]?.dropped.map((entry) => entry.job.id)).toEqual(["fakeboard:d1"]);

    const textRequests = sent.filter(({ url }) => url.includes("/text/")).length;
    await rankJobs(jobs, variant, { fullText: { load: loaded.rankText } });
    // The texts that were loaded come from the cache the second time; only the missing one is asked for again.
    expect(sent.filter(({ url }) => url.includes("/text/")).length).toBe(textRequests + 1);
  });

  it("flags a posting the radar does not know instead of failing", async () => {
    const loaded = jobTexts();
    await expect(loaded.rankText({ id: "fakeboard:x", source: "fakeboard", company: "", title: "", locations: [], workModel: "unknown", remote: false, url: "" })).rejects.toThrow(JobRadarError);
  });
});
