import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { jobSummary, type SourcePlugin, type Transport, type TransportRequest } from "@job-radar/core";
import { runSetup, type SetupTerminal } from "../src/setup.js";

/** Obviously not real keys. */
const GOOD_KEY = "placeholder-good-key";
const BAD_KEY = "placeholder-bad-key";
const OLD_KEY = "placeholder-old-key";
const ENV_VAR = "JOB_RADAR_FIXTURE_API_KEY";

const temporary: string[] = [];
afterEach(() => {
  for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true });
});

function temporaryDirectory(): string {
  const path = mkdtempSync(join(tmpdir(), "job-radar-setup-"));
  temporary.push(path);
  return path;
}

/** An aggregator that needs a key in the `X-Fixture-Key` header, as a test fixture. */
const keyedPlugin: SourcePlugin = {
  id: "fixture",
  label: "Fixture Jobs",
  kind: "aggregator",
  site: "https://fixture.example",
  format: "json",
  official: false,
  terms: { url: "https://fixture.example/terms" },
  credentials: [
    { id: "main", label: "Fixture API key", envVar: ENV_VAR, required: true, howToGetUrl: "https://fixture.example/get-a-key", hint: "Free after sign-up." },
  ],
  skip: (config) => (config.credentials?.["main"] ? undefined : "no key"),
  requests: (config) =>
    (config.searchTerms ?? []).map((term) => ({
      url: `https://fixture.example/jobs?q=${encodeURIComponent(term)}`,
      headers: { "X-Fixture-Key": config.credentials?.["main"] ?? "" },
      label: term,
    })),
  parse: () => ({
    jobs: [jobSummary({ source: "fixture", nativeId: "1", company: "ExampleCo", title: "Engineer", url: "https://fixture.example/jobs/1" })],
  }),
};

const openPlugin: SourcePlugin = {
  ...keyedPlugin,
  id: "open",
  label: "Open Board",
  kind: "board",
  official: true,
  credentials: [],
  skip: () => undefined,
};

interface Session {
  exitCode: number;
  output: string;
  /** The prompts the setup asked, with whether the answer was hidden. */
  questions: { text: string; hidden: boolean }[];
  keysSent: (string | undefined)[];
  /** The environment file's content, empty when it was not written. */
  envFile: string;
  envPath: string;
}

/** Answers the questions in order from `answers` and records everything the setup printed. */
async function setup(answers: string[], options: { existing?: string; env?: Record<string, string>; plugins?: SourcePlugin[]; status?: Record<string, number> } = {}): Promise<Session> {
  const directory = temporaryDirectory();
  const envFile = join(directory, ".env");
  if (options.existing !== undefined) {
    writeFileSync(envFile, options.existing);
    chmodSync(envFile, 0o644);
  }
  const questions: Session["questions"] = [];
  const keysSent: Session["keysSent"] = [];
  let output = "";
  const queue = [...answers];
  const answer = (text: string, hidden: boolean) => {
    questions.push({ text, hidden });
    const next = queue.shift();
    if (next === undefined) throw new Error(`no scripted answer for: ${text}`);
    return Promise.resolve(next);
  };
  const terminal: SetupTerminal = {
    print: (text) => void (output += `${text}\n`),
    ask: (text) => answer(text, false),
    askHidden: (text) => answer(text, true),
  };
  const transport: Transport = async ({ headers }: TransportRequest) => {
    const key = headers?.["X-Fixture-Key"];
    keysSent.push(key);
    const accepted = key === GOOD_KEY;
    const status = accepted ? 200 : (options.status?.[key ?? ""] ?? 401);
    return { status, text: accepted ? "{}" : `denied for ${key ?? ""}`, headers: {}, bytes: 2 };
  };
  const exitCode = await runSetup({
    terminal,
    plugins: options.plugins ?? [openPlugin, keyedPlugin],
    env: options.env ?? {},
    directory,
    transport,
  });
  return { exitCode, output, questions, keysSent, envFile: existsSync(envFile) ? readFileSync(envFile, "utf8") : "", envPath: envFile };
}

/** "Number to toggle" answers that switch the unofficial fixture source on, then continue. */
const ENABLE_FIXTURE = ["2", ""];

describe("job-radar setup", () => {
  it("walks through the sources and one key, tests the key and writes it with the chosen sources", async () => {
    const session = await setup([...ENABLE_FIXTURE, GOOD_KEY]);
    expect(session.exitCode).toBe(0);
    expect(session.keysSent).toEqual([GOOD_KEY]);
    expect(parseEnv(session.envFile)).toEqual({ [ENV_VAR]: GOOD_KEY, JOB_RADAR_SOURCES: "open,fixture" });
    expect(session.output).toContain("https://fixture.example/get-a-key");
    expect(session.output).toContain("Free after sign-up.");
    expect(session.output).toMatch(/Fixture API key.*works/);
  });

  it("keeps the sources chosen in an earlier run and asks again when none is chosen", async () => {
    const again = await setup(["", ""], { env: { JOB_RADAR_SOURCES: "fixture" }, plugins: [openPlugin, keyedPlugin] });
    expect(again.output).toMatch(/1\. \[ \] Open Board/);
    expect(again.output).toMatch(/2\. \[x\] Fixture Jobs/);
    expect(parseEnv(again.envFile)).toEqual({ JOB_RADAR_SOURCES: "fixture" });

    const none = await setup(["1", "", "1", ""]);
    expect(none.output).toContain("Choose at least one source.");
    expect(parseEnv(none.envFile)).toEqual({ JOB_RADAR_SOURCES: "open" });
  });

  it("lists the official source as chosen and the unofficial one as off and explained", async () => {
    const session = await setup([""]);
    expect(session.output).toMatch(/1\. \[x\] Open Board/);
    expect(session.output).toMatch(/2\. \[ \] Fixture Jobs.*unofficial/i);
  });

  it("asks for the key hidden, and prints it nowhere", async () => {
    const session = await setup([...ENABLE_FIXTURE, GOOD_KEY]);
    const keyQuestion = session.questions.find(({ text }) => text.includes("Fixture API key"));
    expect(keyQuestion?.hidden).toBe(true);
    expect(session.output).not.toContain(GOOD_KEY);
    expect(JSON.stringify(session.questions)).not.toContain(GOOD_KEY);
  });

  it("skips a key on Enter, sends no request and writes no key", async () => {
    const session = await setup([...ENABLE_FIXTURE, ""]);
    expect(session.keysSent).toEqual([]);
    expect(parseEnv(session.envFile)).toEqual({ JOB_RADAR_SOURCES: "open,fixture" });
    expect(session.output).toMatch(/Fixture API key.*skipped/);
  });

  it("keeps an existing key that is skipped", async () => {
    const existing = `# mine\n${ENV_VAR}=${OLD_KEY}\n`;
    const session = await setup([...ENABLE_FIXTURE, ""], { existing, env: { [ENV_VAR]: OLD_KEY } });
    expect(parseEnv(session.envFile)[ENV_VAR]).toBe(OLD_KEY);
    expect(session.envFile.startsWith("# mine\n")).toBe(true);
    expect(session.output).toMatch(/Fixture API key.*kept/);
    expect(session.output).not.toContain(OLD_KEY);
  });

  it.runIf(process.platform !== "win32")("writes the file readable by its owner only, also over an existing open file", async () => {
    const session = await setup([...ENABLE_FIXTURE, GOOD_KEY], { existing: "OTHER=1\n" });
    expect(statSync(session.envPath).mode & 0o777).toBe(0o600);
  });

  it("offers retry, keep or skip when the test fails, and never shows the key in the failure", async () => {
    const retried = await setup([...ENABLE_FIXTURE, BAD_KEY, "r", GOOD_KEY]);
    expect(retried.keysSent).toEqual([BAD_KEY, GOOD_KEY]);
    expect(parseEnv(retried.envFile)[ENV_VAR]).toBe(GOOD_KEY);
    expect(retried.output).toContain("HTTP 401");
    expect(retried.output).not.toContain(BAD_KEY);

    const kept = await setup([...ENABLE_FIXTURE, BAD_KEY, "k"]);
    expect(parseEnv(kept.envFile)[ENV_VAR]).toBe(BAD_KEY);
    expect(kept.output).toMatch(/Fixture API key.*not confirmed/);
    expect(kept.output).not.toContain(BAD_KEY);

    const skipped = await setup([...ENABLE_FIXTURE, BAD_KEY, "s"]);
    expect(parseEnv(skipped.envFile)).not.toHaveProperty(ENV_VAR);
  });

  it("asks nothing and writes only the source choice when no chosen source has a key", async () => {
    const session = await setup([""]);
    expect(session.questions.every(({ hidden }) => !hidden)).toBe(true);
    expect(parseEnv(session.envFile)).toEqual({ JOB_RADAR_SOURCES: "open" });
  });

  it("fails with a message that holds no key when the file cannot be written", async () => {
    const directory = temporaryDirectory();
    const blocker = join(directory, "blocker");
    writeFileSync(blocker, "a file, not a directory");
    const failure = await runSetup({
      terminal: { print: () => undefined, ask: async () => "", askHidden: async () => GOOD_KEY },
      plugins: [keyedPlugin],
      env: { JOB_RADAR_ENV_FILE: join(blocker, ".env"), JOB_RADAR_SOURCES: "fixture" },
      directory,
      transport: async () => ({ status: 200, text: "{}", headers: {}, bytes: 2 }),
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "INVALID_CONFIG" });
    expect(String(failure)).not.toContain(GOOD_KEY);
  });
});
