import { readFileSync } from "node:fs";
import type { Transport, TransportRequest } from "@job-radar/core";

/**
 * An invented Ashby job board with the structure of the real API response (see
 * ../fixtures/README.md). This test support is for the tests of this package only: apps keep their
 * own fixtures and fake transports and never import it (rule 14).
 */
const ashbyBoardText = readFileSync(new URL("../fixtures/ashby-board.json", import.meta.url), "utf8");

interface AshbyBoardFixture {
  apiVersion: string;
  jobs: [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>];
}

/** A fresh copy of the fixture board, safe to change in a test. */
export function ashbyBoard(): AshbyBoardFixture {
  return JSON.parse(ashbyBoardText) as AshbyBoardFixture;
}

export const ASHBY_BOARD_API =
  "https://api.ashbyhq.com/posting-api/job-board/ExampleCo?includeCompensation=true";

/** A posting on the fixture board that publishes a salary band and has headings in its text. */
export const postingUrl = "https://jobs.ashbyhq.com/ExampleCo/11111111-1111-4111-8111-111111111111";

/** A posting on the fixture board without salary band and without headings. */
export const plainPostingUrl = "https://jobs.ashbyhq.com/ExampleCo/22222222-2222-4222-8222-222222222222";

/**
 * A transport that answers with fixed bodies by exact URL ("*" matches any URL), 404 otherwise, and
 * records the requests it got.
 */
export function fakeTransport(routes: Record<string, string>): Transport & { requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  const transport = async (request: TransportRequest) => {
    requests.push(request);
    const text = routes[request.url] ?? routes["*"];
    if (text === undefined) return { status: 404, text: "Not Found", headers: {}, bytes: 9 };
    return { status: 200, text, headers: { "content-type": "application/json" }, bytes: text.length };
  };
  return Object.assign(transport, { requests });
}

export const transportServingAshbyBoard = fakeTransport({ [ASHBY_BOARD_API]: ashbyBoardText });

/** A fetch that serves the fixture board, for tests of the fetch transport's limits. */
export const fetchServingAshbyBoard: typeof fetch = async (input) => {
  const url = input instanceof Request ? input.url : input.toString();
  if (url !== ASHBY_BOARD_API) return new Response("Not Found", { status: 404 });
  return new Response(ashbyBoardText, { status: 200, headers: { "content-type": "application/json" } });
};
