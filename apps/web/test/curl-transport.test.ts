import { JobRadarError } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { curlTransport } from "../src/curl-transport.js";
import { fakeCurl, option, options, type CurlCall } from "./support/fake-curl.js";

const INVENTED_KEY = "invented-key-0000";

function headerLines(call: CurlCall | undefined): string[] {
  return call ? options(call, "header").map(String) : [];
}

describe("curl transport through the desktop app", () => {
  it("sends the request to curl on its standard input and reads status, headers, body and transferred bytes", async () => {
    const curl = fakeCurl(() => ({
      status: 200,
      body: '{"jobs":[]}',
      headers: { "content-type": ["application/json"], etag: ['"v1"'], vary: ["Accept", "Origin"] },
      sizeDownload: 4,
    }));
    const response = await curlTransport(curl).call(undefined, {
      url: "https://api.example.invalid/jobs?page=1",
      method: "GET",
      headers: { "x-api-key": INVENTED_KEY },
    });

    expect(response).toEqual({
      status: 200,
      text: '{"jobs":[]}',
      headers: { "content-type": "application/json", etag: '"v1"', vary: "Accept, Origin" },
      bytes: 4,
    });
    const [call] = curl.calls;
    expect(call?.command).toBe("curl");
    expect(option(call as CurlCall, "url")).toBe("https://api.example.invalid/jobs?page=1");
    expect(headerLines(call)).toEqual([`x-api-key: ${INVENTED_KEY}`]);
    expect(option(call as CurlCall, "request")).toBeUndefined();
    // The key is on standard input only, never on the command line other programs can list.
    expect(call?.args.join(" ")).not.toContain(INVENTED_KEY);
  });

  it("asks for a compressed transfer, follows redirects to https only, and reads no user curl config", async () => {
    const curl = fakeCurl(() => ({ status: 200, body: "ok" }));
    await curlTransport(curl)({ url: "https://api.example.invalid/", method: "GET", headers: {} });

    const call = curl.calls[0] as CurlCall;
    expect(option(call, "compressed")).toBe(true);
    expect(option(call, "location")).toBe(true);
    expect(option(call, "proto-redir")).toBe("=https");
    expect(call.args[0]).toBe("--disable");
  });

  it("sends a POST body unchanged, whatever characters it holds", async () => {
    const curl = fakeCurl(() => ({ status: 200, body: "[]" }));
    const body = '{"query":"say \\"hi\\"\\n","path":"C:\\\\x","at":"@file"}\nsecond line\ttab';
    await curlTransport(curl)({ url: "https://api.example.invalid/graphql", method: "POST", headers: { "content-type": "application/json" }, body });

    const call = curl.calls[0] as CurlCall;
    // The body makes it a POST; an explicit method would survive a 303 redirect, which `fetch` turns into a GET.
    expect(option(call, "request")).toBeUndefined();
    expect(option(call, "data-raw")).toBe(body);
  });

  it("sends a POST without a body as a POST, and an empty header as empty", async () => {
    const curl = fakeCurl(() => ({ status: 200, body: "[]" }));
    await curlTransport(curl)({ url: "https://api.example.invalid/ping", method: "POST", headers: { "x-empty": "" } });

    const call = curl.calls[0] as CurlCall;
    expect(option(call, "request")).toBe("POST");
    expect(headerLines(call)).toEqual(["x-empty;"]);
  });

  it("revalidates with If-* headers and reports a 304 as unchanged with no body", async () => {
    const curl = fakeCurl(() => ({ status: 304, headers: { etag: ['"v1"'] } }));
    const response = await curlTransport(curl)({
      url: "https://board.example.invalid/acme",
      method: "GET",
      headers: {},
      validators: { etag: '"v1"', lastModified: "Mon, 30 Nov 2026 10:00:00 GMT" },
    });

    expect(response.status).toBe(304);
    expect(response.text).toBe("");
    expect(headerLines(curl.calls[0])).toEqual(['if-none-match: "v1"', "if-modified-since: Mon, 30 Nov 2026 10:00:00 GMT", "cache-control: max-age=0"]);
  });

  it("returns a status outside 2xx without its body", async () => {
    const curl = fakeCurl(() => ({ status: 404, body: "not here" }));
    const response = await curlTransport(curl)({ url: "https://board.example.invalid/nobody", method: "GET", headers: {} });

    expect(response.status).toBe(404);
    expect(response.text).toBe("");
  });

  it("returns the body of a status outside 2xx when the request asks for it", async () => {
    const curl = fakeCurl(() => ({ status: 404, body: "not here" }));
    const response = await curlTransport(curl)({ url: "https://board.example.invalid/nobody", method: "GET", headers: {}, errorBody: true });

    expect(response).toMatchObject({ status: 404, text: "not here" });
  });

  it("keeps a body that contains curl's separator", async () => {
    const tricky = "before\n--job-radar-curl-write-out--\nafter";
    const curl = fakeCurl(() => ({ status: 200, body: tricky }));
    const response = await curlTransport(curl)({ url: "https://board.example.invalid/", method: "GET", headers: {} });

    expect(response.text).toBe(tricky);
  });

  it("reads no headers from a curl too old to write them", async () => {
    const curl = fakeCurl(() => ({ status: 200, body: "ok", headers: { etag: ['"v1"'] }, headerJson: false }));
    const response = await curlTransport(curl)({ url: "https://board.example.invalid/", method: "GET", headers: {} });

    expect(response).toMatchObject({ status: 200, text: "ok", headers: {} });
  });

  it("fails with NETWORK when curl times out or cannot connect", async () => {
    const timedOut = fakeCurl(() => ({ exitCode: 28, stderr: "curl: (28) Operation timed out" }));
    await expect(curlTransport(timedOut, { timeoutMs: 1000 })({ url: "https://slow.example.invalid/", method: "GET", headers: {} })).rejects.toMatchObject({
      code: "NETWORK",
      message: "Request to slow.example.invalid timed out after 1000 ms",
    });

    const unreachable = fakeCurl(() => ({ exitCode: 6, stderr: "curl: (6) Could not resolve host: gone.example.invalid\n" }));
    await expect(curlTransport(unreachable)({ url: "https://gone.example.invalid/", method: "GET", headers: {} })).rejects.toMatchObject({
      code: "NETWORK",
      message: "Could not reach gone.example.invalid: curl: (6) Could not resolve host: gone.example.invalid",
    });
  });

  it("lets a request's own timeout win over the transport's, for curl and for the error message", async () => {
    const curl = fakeCurl(() => ({ status: 200, body: "ok" }));
    await curlTransport(curl, { timeoutMs: 1000 })({ url: "https://api.example.invalid/", method: "GET", headers: {}, timeoutMs: 180000 });
    await curlTransport(curl, { timeoutMs: 1000 })({ url: "https://api.example.invalid/", method: "GET", headers: {} });
    expect(option(curl.calls[0] as CurlCall, "max-time")).toBe("180");
    expect(option(curl.calls[1] as CurlCall, "max-time")).toBe("1");

    const timedOut = fakeCurl(() => ({ exitCode: 28, stderr: "curl: (28) Operation timed out" }));
    await expect(curlTransport(timedOut, { timeoutMs: 1000 })({ url: "https://slow.example.invalid/", method: "GET", headers: {}, timeoutMs: 5000 })).rejects.toMatchObject({
      message: "Request to slow.example.invalid timed out after 5000 ms",
    });
  });

  it("fails with RESPONSE_TOO_LARGE above the size limit", async () => {
    const curlLimit = fakeCurl(() => ({ exitCode: 63, stderr: "curl: (63) Maximum file size exceeded" }));
    await expect(curlTransport(curlLimit, { maxBytes: 10 })({ url: "https://big.example.invalid/", method: "GET", headers: {} })).rejects.toMatchObject({
      code: "RESPONSE_TOO_LARGE",
    });
    expect(option(curlLimit.calls[0] as CurlCall, "max-filesize")).toBe("10");

    // Six characters, twelve bytes.
    const unannounced = fakeCurl(() => ({ status: 200, body: "ääääää" }));
    await expect(curlTransport(unannounced, { maxBytes: 10 })({ url: "https://big.example.invalid/", method: "GET", headers: {} })).rejects.toMatchObject({
      code: "RESPONSE_TOO_LARGE",
    });
  });

  it("fails with NETWORK when the desktop app refuses to run curl", async () => {
    const refused = fakeCurl(() => ({ refuse: "EPERM: full-access is not granted" }));
    const error = await curlTransport(refused)({ url: "https://api.example.invalid/", method: "GET", headers: {} }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(JobRadarError);
    expect(error).toMatchObject({ code: "NETWORK", message: "The desktop app could not run curl for api.example.invalid: EPERM: full-access is not granted" });
  });

  it("refuses a header with a line break without naming its value", async () => {
    const curl = fakeCurl(() => ({ status: 200 }));
    const error = await curlTransport(curl)({
      url: "https://api.example.invalid/",
      method: "GET",
      headers: { "x-api-key": `${INVENTED_KEY}\nx-injected: 1` },
    }).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: "INVALID_CONFIG" });
    expect(String((error as Error).message)).not.toContain(INVENTED_KEY);
    expect(curl.calls).toEqual([]);
  });
});
