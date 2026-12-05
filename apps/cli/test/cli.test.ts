import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { readFileSync } from "node:fs";
import type { Transport, TransportRequest } from "@job-radar/core";

const boardText = readFileSync(new URL("./fixtures/ashby-board.json", import.meta.url), "utf8");
const BOARD_API = "https://api.ashbyhq.com/posting-api/job-board/ExampleCo?includeCompensation=true";
const postingUrl = "https://jobs.ashbyhq.com/ExampleCo/11111111-1111-4111-8111-111111111111";

/** Serves the fixture board for ExampleCo and answers every other request with 404. */
const transport: Transport = async ({ url }: TransportRequest) =>
  url === BOARD_API
    ? { status: 200, text: boardText, headers: { "content-type": "application/json" }, bytes: Buffer.byteLength(boardText) }
    : { status: 404, text: "Not Found", headers: {}, bytes: 9 };

async function run(args: string[]) {
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli(args, {
    transport,
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
  });
  return { exitCode, stdout, stderr };
}

describe("job-radar CLI", () => {
  it("prints the posting as pretty JSON and exits 0", async () => {
    const { exitCode, stdout, stderr } = await run([postingUrl]);
    expect(exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(stdout.endsWith("\n")).toBe(true);
    expect(stdout).toContain('\n  "title": "Senior Example Engineer",\n');
    expect(JSON.parse(stdout)).toMatchObject({
      id: "ashby:11111111-1111-4111-8111-111111111111",
      source: "ashby",
      company: "ExampleCo",
      url: postingUrl,
    });
  });

  it("prints the error code and message on stderr and exits 1 for an unsupported URL", async () => {
    const { exitCode, stdout, stderr } = await run(["https://example.com/jobs/1"]);
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe("UNSUPPORTED_URL: No plugin supports this URL: https://example.com/jobs/1\n");
  });

  it.each([
    ["no argument", []],
    ["two arguments", [postingUrl, postingUrl]],
  ])("prints usage and exits 2 with %s", async (_label, args) => {
    const { exitCode, stdout, stderr } = await run(args);
    expect(exitCode).toBe(2);
    expect(stdout).toBe("");
    expect(stderr).toMatch(/^usage: job-radar <posting-url>/);
  });

  it("reports a fetch failure on stderr with its code and exits 1", async () => {
    const { exitCode, stdout, stderr } = await run(["https://jobs.ashbyhq.com/NoSuchCompany/abc"]);
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe('BOARD_NOT_FOUND: No Ashby job board for "NoSuchCompany"\n');
  });
});
