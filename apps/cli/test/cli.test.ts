import { mkdtemp, readdir, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryCacheStore, type CacheStore, type Transport, type TransportRequest } from "@job-radar/core";
import { runCli } from "../src/cli.js";

const boardText = readFileSync(new URL("./fixtures/ashby-board.json", import.meta.url), "utf8");
const BOARD_API = "https://api.ashbyhq.com/posting-api/job-board/ExampleCo?includeCompensation=true";
const postingUrl = "https://jobs.ashbyhq.com/ExampleCo/11111111-1111-4111-8111-111111111111";

const requested: string[] = [];

/** Serves the fixture board for ExampleCo, answers every other request with 404 and records the URLs. */
const transport: Transport = async ({ url }: TransportRequest) => {
  requested.push(url);
  return url === BOARD_API
    ? { status: 200, text: boardText, headers: { "content-type": "application/json" }, bytes: Buffer.byteLength(boardText) }
    : { status: 404, text: "Not Found", headers: {}, bytes: 9 };
};

async function run(args: string[], cache: CacheStore = memoryCacheStore(), env: Record<string, string | undefined> = {}) {
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli(args, {
    transport,
    cache,
    env,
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
    expect(stderr).toMatch(/^usage: job-radar \[--cache-dir <directory>\] <posting-url>/);
  });

  it("reports a fetch failure on stderr with its code and exits 1", async () => {
    const { exitCode, stdout, stderr } = await run(["https://jobs.ashbyhq.com/NoSuchCompany/abc"]);
    expect(exitCode).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toBe('BOARD_NOT_FOUND: No Ashby job board for "NoSuchCompany"\n');
  });
});

describe("job-radar CLI cache", () => {
  it("keeps the board it loaded and its full texts in the cache", async () => {
    const written: string[] = [];
    const recording: CacheStore = {
      get: async () => undefined,
      set: async (_key, value) => {
        written.push(value);
      },
    };

    const { exitCode } = await run([postingUrl], recording);

    expect(exitCode).toBe(0);
    expect(written.some((value) => value.includes('"id":"ashby:11111111-1111-4111-8111-111111111111"'))).toBe(true);
    expect(written.some((value) => value.includes("Example text about the role."))).toBe(true);
  });

  it("prints the same posting a second time without loading the board again while the cache is fresh", async () => {
    const cache = memoryCacheStore();
    requested.length = 0;

    const first = await run([postingUrl], cache);
    const second = await run([postingUrl], cache);

    expect(second.exitCode).toBe(0);
    expect(second.stdout).toBe(first.stdout);
    expect(requested).toEqual([BOARD_API]);
  });
});

describe("job-radar CLI cache directory", () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "job-radar-cli-"));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  /** Runs the CLI with the real file cache, which only the environment and flags point somewhere. */
  async function runWithFiles(args: string[], env: Record<string, string | undefined>) {
    let stderr = "";
    const exitCode = await runCli(args, { transport, env, stdout: () => undefined, stderr: (text) => (stderr += text) });
    return { exitCode, stderr };
  }
  const filesIn = (path: string) => readdir(path).catch(() => []);

  it("keeps its cache in the platform cache directory, wherever it is started", async ({ onTestFinished }) => {
    vi.stubEnv("HOME", directory);
    onTestFinished(() => { vi.unstubAllEnvs(); });
    const { exitCode } = await runWithFiles([postingUrl], { XDG_CACHE_HOME: directory, LOCALAPPDATA: directory });
    const expected = process.platform === "darwin" ? join(directory, "Library", "Caches", "job-radar")
      : process.platform === "win32" ? join(directory, "job-radar", "cache")
      : join(directory, "job-radar");

    expect(exitCode).toBe(0);
    expect((await filesIn(expected)).length).toBeGreaterThan(0);
    expect(await filesIn(join(process.cwd(), ".job-radar"))).toEqual([]);
  });

  it("takes the directory from JOB_RADAR_CACHE_DIR", async () => {
    const target = join(directory, "from-env");

    await runWithFiles([postingUrl], { JOB_RADAR_CACHE_DIR: target, XDG_CACHE_HOME: join(directory, "xdg") });

    expect((await filesIn(target)).length).toBeGreaterThan(0);
    expect(await filesIn(join(directory, "xdg"))).toEqual([]);
  });

  it("takes the directory from --cache-dir over the environment", async () => {
    const fromFlag = join(directory, "from-flag");

    const { exitCode } = await runWithFiles(["--cache-dir", fromFlag, postingUrl], { JOB_RADAR_CACHE_DIR: join(directory, "from-env") });

    expect(exitCode).toBe(0);
    expect((await filesIn(fromFlag)).length).toBeGreaterThan(0);
    expect(await filesIn(join(directory, "from-env"))).toEqual([]);
  });

  it("accepts the flag after the URL and rejects a flag without a value or an unknown flag with the usage", async () => {
    const after = await runWithFiles([postingUrl, "--cache-dir", join(directory, "after")], {});
    const missing = await runWithFiles([postingUrl, "--cache-dir"], {});
    const unknown = await runWithFiles(["--nope", postingUrl], {});

    expect(after.exitCode).toBe(0);
    expect([missing.exitCode, unknown.exitCode]).toEqual([2, 2]);
    expect(missing.stderr).toMatch(/^usage: /);
    expect(unknown.stderr).toMatch(/^usage: /);
  });
});
