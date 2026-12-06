import { describe, expect, it } from "vitest";
import { JobRadarError, testCredential, type SourcePlugin, type Transport } from "@job-radar/core";

const KEY = "placeholder-key-1234";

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
});
