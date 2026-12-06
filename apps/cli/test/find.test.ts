import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { memoryCacheStore, type Transport } from "@job-radar/core";
import { runCli } from "../src/cli.js";

const leverBoard = readFileSync(new URL("./fixtures/lever-board.json", import.meta.url), "utf8");
const ashbyBoard = readFileSync(new URL("./fixtures/ashby-board.json", import.meta.url), "utf8");

/** Invented company "exampleco": a Lever board with three jobs and an Ashby board; nothing else exists. */
const transport: Transport = async ({ url }) => {
  const ok = (text: string) => ({ status: 200, text, headers: {}, bytes: text.length });
  if (url.startsWith("https://api.lever.co/v0/postings/exampleco?")) return ok(leverBoard);
  if (url.startsWith("https://api.ashbyhq.com/posting-api/job-board/exampleco?")) return ok(ashbyBoard);
  return { status: 404, text: "", headers: {}, bytes: 0 };
};

async function find(args: string[], io: { transport?: Transport; env?: Record<string, string> } = {}) {
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli(["find", ...args], {
    transport: io.transport ?? transport,
    cache: memoryCacheStore(),
    env: io.env ?? {},
    directory: "/nonexistent/.job-radar",
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
  });
  return { exitCode, stdout, stderr };
}

describe("job-radar find", () => {
  it("prints the boards of a company by system, slug and job count", async () => {
    const { exitCode, stdout, stderr } = await find(["exampleco"]);
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    const rows = stdout.split("\n").filter((line) => /^(lever|ashby)\b/.test(line));
    expect(rows.map((row) => row.split(/\s{2,}/))).toEqual([
      ["lever", "exampleco", "exampleco", "3"],
      ["ashby", "exampleco", "exampleco", "1"],
    ]);
  });

  it("takes a board URL and a name of several words", async () => {
    const byUrl = await find(["https://jobs.lever.co/exampleco"]);
    expect(byUrl.exitCode).toBe(0);
    expect(byUrl.stdout).toMatch(/^lever\s+exampleco\b/m);
    expect(byUrl.stdout).not.toMatch(/^ashby\b/m);

    const byName = await find(["Exampleco", "GmbH"]);
    expect(byName.stdout).toMatch(/^lever\s+exampleco\b/m);
  });

  it("says so and exits with 1 when no board has jobs", async () => {
    const { exitCode, stdout } = await find(["nonexistent"]);
    expect(exitCode).toBe(1);
    expect(stdout).toContain('No board with open jobs found for "nonexistent"');
  });

  it("names the probes that failed on stderr and still prints the boards it found", async () => {
    const flaky: Transport = (request) =>
      request.url.includes("ashbyhq") ? Promise.reject(new Error("connection reset")) : transport(request);
    const { exitCode, stdout, stderr } = await find(["exampleco"], { transport: flaky });
    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/^lever\s+exampleco\b/m);
    expect(stderr).toContain("ashby");
    expect(stderr).toContain("NETWORK");
  });

  it("is a usage error without a query and for a URL no board system recognizes", async () => {
    expect((await find([])).exitCode).toBe(2);
    expect((await find(["&&&"])).exitCode).toBe(2);
    const unsupported = await find(["https://example.org/careers"]);
    expect(unsupported.exitCode).toBe(1);
    expect(unsupported.stderr).toContain("UNSUPPORTED_URL");
  });

  it("asks only the sources that are on: unofficial ones stay off until JOB_RADAR_SOURCES lists them", async () => {
    const asked: string[] = [];
    const recording: Transport = (request) => {
      asked.push(new URL(request.url).hostname);
      return transport(request);
    };
    await find(["exampleco"], { transport: recording });
    expect(asked).not.toContain("apply.workable.com");
    expect(asked).toContain("api.lever.co");

    asked.length = 0;
    await find(["exampleco"], { transport: recording, env: { JOB_RADAR_SOURCES: "workable" } });
    expect(asked).toEqual(["apply.workable.com"]);
  });

  it("says the result may be incomplete when a probe failed", async () => {
    const flaky: Transport = (request) =>
      request.url.includes("ashbyhq") ? Promise.reject(new Error("connection reset")) : transport(request);
    expect((await find(["exampleco"], { transport: flaky })).stdout).toContain("may be incomplete");
    expect((await find(["nonexistent"], { transport: flaky })).stdout).toContain("may be incomplete");
    expect((await find(["exampleco"])).stdout).not.toContain("incomplete");
  });

  it("reads a query that starts with a dash as a name, not an option", async () => {
    const { exitCode, stdout } = await find(["-nonexistent"]);
    expect(exitCode).toBe(1);
    expect(stdout).toContain('"-nonexistent"');
    const afterTerminator = await find(["--", "-x"]);
    expect(afterTerminator.stdout).toContain('"-x"');
  });
});
