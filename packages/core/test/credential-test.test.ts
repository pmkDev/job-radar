import { describe, expect, it } from "vitest";
import { JobRadarError, testCredential, type SourcePlugin, type Transport } from "@job-radar/core";

const KEY = "placeholder-key";

const keyed: SourcePlugin = {
  id: "keyed",
  label: "Keyed",
  kind: "aggregator",
  site: "https://keyed.invalid",
  format: "json",
  official: true,
  terms: { url: "https://keyed.invalid/terms" },
  credentials: [{ id: "main", label: "Key", envVar: "JOB_RADAR_KEYED_API_KEY", required: true, howToGetUrl: "https://keyed.invalid/key", hint: "" }],
  requests: ({ credentials }) => [{ url: "https://keyed.invalid/jobs", headers: { "X-Api-Key": credentials?.["main"] ?? "" } }],
  parse: () => ({ jobs: [] }),
};

const answer =
  (status: number): Transport =>
  async () => ({ status, text: status === 200 ? "{}" : "", headers: {}, bytes: 2 });

describe("testCredential", () => {
  it("works when the source answers", async () => {
    expect(await testCredential(keyed, "main", KEY, {}, answer(200))).toEqual({ result: "works" });
  });

  it("fails when the source refuses, without the key in the message", async () => {
    const result = await testCredential(keyed, "main", KEY, {}, answer(401));
    expect(result.result).toBe("failed");
    expect(result.message).toBeTruthy();
    expect(result.message).not.toContain(KEY);
  });

  it("removes the key from the message of a failing transport", async () => {
    const transport: Transport = async () => {
      throw new JobRadarError("NETWORK", `connection to keyed.invalid with ${KEY} failed`);
    };
    const result = await testCredential(keyed, "main", KEY, {}, transport);
    expect(result.result).toBe("failed");
    expect(result.message).not.toContain(KEY);
  });

  it("removes the other credentials and the percent-encoded key from the message too", async () => {
    const other = "placeholder-other";
    const encoded = "placeholder key&1";
    const transport: Transport = async () => {
      throw new JobRadarError("NETWORK", `GET /jobs?k=${encodeURIComponent(encoded)} with ${other} failed`);
    };
    const result = await testCredential(keyed, "main", encoded, { second: other }, transport);
    expect(result.message).toBe("GET /jobs?k=*** with *** failed");
  });

  it("leaves a message alone for a blank key instead of splitting it between characters", async () => {
    const transport: Transport = async () => {
      throw new JobRadarError("NETWORK", "connection failed");
    };
    expect((await testCredential(keyed, "main", "", {}, transport)).message).toBe("connection failed");
  });
});
