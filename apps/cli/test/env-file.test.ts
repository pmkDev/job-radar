import { mkdtempSync, readFileSync, statSync, writeFileSync, chmodSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { saveEnvValues } from "../src/env-file.js";

/** Obviously not real values. */
const FIRST = "placeholder-first";
const SECOND = "placeholder-second";
const posix = process.platform !== "win32";

const created: string[] = [];
afterEach(() => {
  for (const path of created.splice(0)) rmSync(path, { recursive: true, force: true });
});

function directory(): string {
  const path = mkdtempSync(join(tmpdir(), "job-radar-env-"));
  created.push(path);
  return path;
}

function mode(path: string): number {
  return statSync(path).mode & 0o777;
}

describe("saveEnvValues", () => {
  it.runIf(posix)("creates the file readable by its owner only, also in a directory that does not exist yet", async () => {
    const file = join(directory(), "nested", ".env");
    await saveEnvValues(file, { JOB_RADAR_A_KEY: FIRST });
    expect(mode(file)).toBe(0o600);
    expect(parseEnv(readFileSync(file, "utf8"))).toEqual({ JOB_RADAR_A_KEY: FIRST });
  });

  it.runIf(posix)("narrows the permissions of an existing file that others could read", async () => {
    const file = join(directory(), ".env");
    writeFileSync(file, "");
    chmodSync(file, 0o644);
    await saveEnvValues(file, { JOB_RADAR_A_KEY: FIRST });
    expect(mode(file)).toBe(0o600);
  });

  it("keeps the values and comments that are not written and replaces the ones that are", async () => {
    const file = join(directory(), ".env");
    writeFileSync(file, `# my keys\nJOB_RADAR_A_KEY=${FIRST}\nJOB_RADAR_B_KEY=${SECOND}\nOTHER=1\n`);
    await saveEnvValues(file, { JOB_RADAR_B_KEY: "placeholder-new", JOB_RADAR_C_KEY: "placeholder-third" });
    const text = readFileSync(file, "utf8");
    expect(text.startsWith("# my keys\n")).toBe(true);
    expect(parseEnv(text)).toEqual({
      JOB_RADAR_A_KEY: FIRST,
      JOB_RADAR_B_KEY: "placeholder-new",
      OTHER: "1",
      JOB_RADAR_C_KEY: "placeholder-third",
    });
  });

  it("writes values that Node's env-file support reads back unchanged", async () => {
    const file = join(directory(), ".env");
    const values = {
      PLAIN: "abc123",
      SPACES: "has some spaces",
      HASH: "before # after",
      SINGLE_QUOTE: "it's here",
      DOUBLE_QUOTE: 'say "hi"',
      EQUALS: "a=b==",
      EMPTY: "",
    };
    await saveEnvValues(file, values);
    expect(parseEnv(readFileSync(file, "utf8"))).toEqual(values);
  });

  it("rejects a value with a line break without echoing it and leaves the file alone", async () => {
    const file = join(directory(), ".env");
    writeFileSync(file, "KEEP=1\n");
    const secret = "placeholder\nsecret-tail";
    const failure = await saveEnvValues(file, { JOB_RADAR_A_KEY: secret }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "INVALID_CONFIG" });
    expect(String(failure)).not.toContain("secret-tail");
    expect(readFileSync(file, "utf8")).toBe("KEEP=1\n");
  });

  it("leaves no temporary file behind", async () => {
    const dir = directory();
    await saveEnvValues(join(dir, ".env"), { A: "1" });
    expect(readdirSync(dir)).toEqual([".env"]);
  });
});
