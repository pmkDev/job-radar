import { describe, expect, it } from "vitest";
import { ERROR_BODY_MAX_BYTES, fetchTransport } from "@job-radar/core";

const URL_ = "https://example.test/x";

describe("fetchTransport per-request options", () => {
  it("uses the timeout of the request instead of its own default", async () => {
    let signal: AbortSignal | null | undefined;
    const doFetch: typeof fetch = async (_input, init) => {
      signal = init?.signal;
      return new Response("{}", { status: 200 });
    };
    const transport = fetchTransport({ fetch: doFetch, timeoutMs: 1 });
    await transport({ url: URL_, method: "GET", headers: {}, timeoutMs: 60_000 });
    // The default of 1 ms would have aborted by now; the request's 60 s has not.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(signal?.aborted).toBe(false);
  });

  it("keeps the body of an error answer only when asked", async () => {
    const doFetch: typeof fetch = async () => new Response('{"error":"x"}', { status: 400 });
    const transport = fetchTransport({ fetch: doFetch });
    expect((await transport({ url: URL_, method: "GET", headers: {} })).text).toBe("");
    const asked = await transport({ url: URL_, method: "GET", headers: {}, errorBody: true });
    expect(asked).toMatchObject({ status: 400, text: '{"error":"x"}' });
  });

  it("cuts an error body at its own limit instead of failing, however large it is", async () => {
    const doFetch: typeof fetch = async () => new Response("x".repeat(ERROR_BODY_MAX_BYTES * 4), { status: 500 });
    const transport = fetchTransport({ fetch: doFetch, maxBytes: 10 * ERROR_BODY_MAX_BYTES });
    const answer = await transport({ url: URL_, method: "GET", headers: {}, errorBody: true });
    expect(answer.status).toBe(500);
    expect(answer.bytes).toBe(ERROR_BODY_MAX_BYTES);
    expect(answer.text).toHaveLength(ERROR_BODY_MAX_BYTES);
  });
});
