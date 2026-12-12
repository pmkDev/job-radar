import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { JobRadarError, type Transport, type TransportRequest } from "@job-radar/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkCitations, runCitationCheck } from "../src/citation-check.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));

type Signals = Record<"size" | "funding" | "layoffs", { finding: string; url: string; quote: string } | undefined>;

/** A research file for invented companies, in the stored format. */
function researchFile(companies: Record<string, Signals>): string {
  const research = Object.entries(companies).map(([company, signals]) => ({
    companyKey: company.toLowerCase(),
    record: {
      company,
      researchedOn: "2026-01-10",
      promptVersion: "employer-research@1",
      model: "fake-model",
      signals: (["size", "funding", "layoffs"] as const).map((id) => {
        const signal = signals[id];
        return signal === undefined
          ? { id, state: "unknown", reason: "not-found" }
          : { id, state: "known", finding: signal.finding, citation: { url: signal.url, title: "Page", quote: signal.quote, retrievedOn: "2026-01-10" } };
      }),
    },
  }));
  return JSON.stringify({ schemaVersion: 1, research });
}

const PAGES: Record<string, { status: number; text: string }> = {
  "https://example.test/acme/about": { status: 200, text: "<html><body><h1>Acme Example GmbH</h1><p>We are a team of 120 people &amp; growing.</p><a href='https://example.test/other'>more</a></body></html>" },
  "https://example.test/acme/news": { status: 200, text: "<html><body><p>Acme closed a funding round.</p></body></html>" },
  "https://example.test/gone": { status: 404, text: "" },
  "https://example.test/members": { status: 403, text: "" },
  "https://example.test/signin": { status: 200, text: "<html><body><form><input type='password' name='p'></form></body></html>" },
};

function fakeTransport(requests: string[] = []): Transport {
  return async (request: TransportRequest) => {
    requests.push(request.url);
    if (request.url === "https://example.test/down") throw new JobRadarError("NETWORK", "connection refused");
    const page = PAGES[request.url] ?? { status: 404, text: "" };
    return { status: page.status, text: page.text, headers: {}, bytes: page.text.length };
  };
}

const about = "https://example.test/acme/about";
const news = "https://example.test/acme/news";

describe("citation check", () => {
  it("reports found and not-found quotes and the validity rate", async () => {
    const file = researchFile({
      "Acme Example GmbH": {
        size: { finding: "50-250", url: about, quote: "a team of 120 people & growing" },
        funding: { finding: "sound", url: news, quote: "Acme closed a funding round." },
        layoffs: { finding: "none", url: news, quote: "Acme announced no layoffs at all." },
      },
    });
    const report = await checkCitations(file, fakeTransport(), () => new Date("2026-03-01T10:00:00Z"));
    expect(report.checkedOn).toBe("2026-03-01");
    expect(report.counts).toEqual({ found: 2, "not-found": 1, unreachable: 0, "login-required": 0 });
    expect(report.validityRate).toBeCloseTo(2 / 3);
    expect(report.citations.map((c) => c.verdict)).toEqual(["found", "found", "not-found"]);
  });

  it("reports unreachable URLs and pages that need a login apart from not-found", async () => {
    const file = researchFile({
      "Beta Example AG": {
        size: { finding: "under-50", url: "https://example.test/gone", quote: "ten people" },
        funding: { finding: "sound", url: "https://example.test/members", quote: "profitable" },
        layoffs: { finding: "none", url: "https://example.test/down", quote: "no layoffs" },
      },
      "Gamma Example SE": {
        size: { finding: "over-1000", url: "https://example.test/signin", quote: "thousands of staff" },
        funding: undefined,
        layoffs: undefined,
      },
    });
    const report = await checkCitations(file, fakeTransport());
    expect(report.counts).toEqual({ found: 0, "not-found": 0, unreachable: 2, "login-required": 2 });
    expect(report.citations.map((c) => c.verdict)).toEqual(["unreachable", "login-required", "unreachable", "login-required"]);
    expect(report.validityRate).toBeNull();
  });

  it("requests each cited URL exactly once and follows no link of the page", async () => {
    const requests: string[] = [];
    const file = researchFile({
      "Acme Example GmbH": {
        size: { finding: "50-250", url: about, quote: "Acme Example GmbH" },
        funding: { finding: "sound", url: about, quote: "growing" },
        layoffs: { finding: "none", url: about, quote: "not on the page" },
      },
      "Delta Example Ltd": { size: { finding: "50-250", url: about, quote: "120 people" }, funding: undefined, layoffs: undefined },
    });
    const report = await checkCitations(file, fakeTransport(requests));
    expect(requests).toEqual([about]);
    expect(report.urls).toBe(1);
    expect(report.quotes).toBe(4);
  });

  it("compares a quote the research cut at its length limit without the cut-off mark", async () => {
    const file = researchFile({ "Acme Example GmbH": { size: { finding: "50-250", url: about, quote: "a team of 120 people…" }, funding: undefined, layoffs: undefined } });
    expect((await checkCitations(file, fakeTransport())).counts.found).toBe(1);
  });

  it("rejects a file that is not stored research", async () => {
    await expect(checkCitations(JSON.stringify({ research: "x" }), fakeTransport())).rejects.toBeInstanceOf(JobRadarError);
  });
});

describe("citation-check command", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "citation-check-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const io = (out: string[], err: string[], extra: object = {}) => ({ stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t), transport: fakeTransport(), now: () => new Date("2026-03-01T10:00:00Z"), ...extra });

  it("prints the summary and writes a report without quotes or page text", async () => {
    const input = join(folder, "research.json");
    writeFileSync(input, researchFile({ "Acme Example GmbH": { size: { finding: "50-250", url: about, quote: "a team of 120 people" }, funding: undefined, layoffs: undefined } }));
    const out: string[] = [];
    const err: string[] = [];
    expect(await runCitationCheck([input], io(out, err, { reportDirectory: join(folder, "reports") }))).toBe(0);
    expect(out.join("")).toContain("validity rate (found / read): 100.0%");
    const written = readFileSync(join(folder, "reports", "2026-03-01-citations.json"), "utf8");
    expect(written).not.toContain("120 people");
    expect(JSON.parse(written).counts.found).toBe(1);
  });

  it("exits 2 for missing arguments, an unreadable file and invalid JSON", async () => {
    const bad = join(folder, "bad.json");
    writeFileSync(bad, "{");
    for (const args of [[], [join(folder, "missing.json")], [bad]]) {
      const err: string[] = [];
      expect(await runCitationCheck(args, io([], err))).toBe(2);
      expect(err.join("")).not.toBe("");
    }
    expect(existsSync(join(folder, "reports"))).toBe(false);
  });
});

describe("citation check is local only", () => {
  const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8" });

  it("writes its reports where git ignores them, and no tracked file holds one", () => {
    expect(() => git("check-ignore", "--no-index", "-q", ".job-radar/citation-checks/2026-03-01-citations.json")).not.toThrow();
    expect(git("ls-files", ".job-radar")).toBe("");
    const tracked = git("ls-files", "-z").split("\0").filter((path) => /(^|\/)[^/]*citations?\.json$/.test(path));
    expect(tracked).toEqual([]);
  });

  it("is referenced by no workflow", () => {
    const folder = join(root, ".github", "workflows");
    for (const name of readdirSync(folder)) {
      const text = readFileSync(join(folder, name), "utf8");
      expect(text, name).not.toMatch(/citation[-_ ]?check/i);
    }
  });
});
