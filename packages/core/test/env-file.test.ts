import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { envFilePath, loadEnvFile } from "../src/node.js";

function directory(): string {
  return mkdtempSync(join(tmpdir(), "job-radar-env-"));
}

describe("envFilePath", () => {
  it("defaults to .env in the data directory and honours JOB_RADAR_ENV_FILE", () => {
    expect(envFilePath({}, ".job-radar")).toBe(join(".job-radar", ".env"));
    expect(envFilePath({ JOB_RADAR_ENV_FILE: "/somewhere/keys.env" }, ".job-radar")).toBe("/somewhere/keys.env");
  });
});

describe("loadEnvFile", () => {
  it("sets the variables of the file that are not set yet, and ignores a file that does not exist", () => {
    const file = join(directory(), ".env");
    writeFileSync(file, "JOB_RADAR_TEST_LOADED=from-file\nJOB_RADAR_TEST_PRESET=from-file\n");
    process.env["JOB_RADAR_TEST_PRESET"] = "from-shell";
    try {
      loadEnvFile(file);
      expect(process.env["JOB_RADAR_TEST_LOADED"]).toBe("from-file");
      expect(process.env["JOB_RADAR_TEST_PRESET"]).toBe("from-shell");
      expect(() => loadEnvFile(join(directory(), "missing.env"))).not.toThrow();
    } finally {
      delete process.env["JOB_RADAR_TEST_LOADED"];
      delete process.env["JOB_RADAR_TEST_PRESET"];
    }
  });
});
