import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memoryCacheStore, type Transport, type TransportRequest } from "@job-radar/core";
import { starterCompanies } from "@job-radar/sources";
import { runCli } from "../src/cli.js";

const leverBoard = readFileSync(new URL("./fixtures/lever-board.json", import.meta.url), "utf8");
const ashbyBoard = readFileSync(new URL("./fixtures/ashby-board.json", import.meta.url), "utf8");
const leverSlugs = starterCompanies.filter(({ system }) => system === "lever").map(({ slug }) => slug);

describe("job-radar snapshot with Lever", () => {
  it("fetches the Lever starter boards, falling back to the EU host for a board the US host does not know", async () => {
    const [onUs, onEu] = leverSlugs;
    const requested: string[] = [];
    const transport: Transport = async ({ url }: TransportRequest) => {
      requested.push(url);
      const { hostname, pathname } = new URL(url);
      const notFound = { status: 404, text: "Not Found", headers: {}, bytes: 9 };
      const ok = (text: string) => ({ status: 200, text, headers: {}, bytes: text.length });
      if (hostname === "api.ashbyhq.com") return ok(ashbyBoard);
      if (hostname === "api.lever.co") return pathname.endsWith(`/${onEu}`) ? notFound : ok(leverBoard);
      return hostname === "api.eu.lever.co" && pathname.endsWith(`/${onEu}`) ? ok(leverBoard) : notFound;
    };
    const directory = join(mkdtempSync(join(tmpdir(), "job-radar-cli-")), ".job-radar");

    const exitCode = await runCli(["snapshot"], {
      transport,
      cache: memoryCacheStore(),
      env: { JOB_RADAR_SOURCES: "ashby,lever" },
      directory,
      now: () => Date.parse("2026-12-05T10:00:00.000Z"),
      stdout: () => undefined,
      stderr: () => undefined,
    });

    expect(exitCode).toBe(0);
    const snapshot = JSON.parse(readFileSync(join(directory, "snapshot.json"), "utf8")) as {
      sources: Record<string, unknown>[];
      jobs: { id: string; source: string }[];
    };
    expect(snapshot.sources.find((source) => source["source"] === "lever")).toMatchObject({ state: "ok" });
    expect(snapshot.jobs.filter(({ source }) => source === "lever")).toHaveLength(3);
    expect(requested).toContain(`https://api.eu.lever.co/v0/postings/${onEu}?mode=json`);
    expect(requested).not.toContain(`https://api.eu.lever.co/v0/postings/${onUs}?mode=json`);
  });
});
