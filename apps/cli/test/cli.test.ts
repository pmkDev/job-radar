import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { fetchServingAshbyBoard as fetch, postingUrl } from "../../../packages/sources/test/support/ashby.js";

async function run(args: string[]) {
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli(args, {
    fetch,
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
    expect(stdout).toContain('\n  "title": "Strategy & Operations, Customer Success",\n');
    expect(JSON.parse(stdout)).toMatchObject({ company: "Ashby", source: "ashby" });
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
    expect(stderr).toBe('BOARD_NOT_FOUND: No Ashby job board for company "NoSuchCompany"\n');
  });
});
