import { readFileSync } from "node:fs";

/**
 * Recorded, trimmed response of Ashby's public job board (see ../fixtures/README.md). This test support
 * is shared with the CLI and MCP tests in apps/, which import it by relative path.
 */
const ashbyBoardFixture = readFileSync(
  new URL("../fixtures/ashby-board.json", import.meta.url),
  "utf8",
);

const ASHBY_BOARD_API =
  "https://api.ashbyhq.com/posting-api/job-board/Ashby?includeCompensation=true";

/** A posting on the recorded board that publishes a salary band. */
export const postingUrl = "https://jobs.ashbyhq.com/Ashby/d46e79d4-43fd-477f-aa06-25b604715223";

/**
 * A fetch that serves fixed bodies by exact URL ("*" matches any URL) and answers 404 otherwise.
 */
export function fakeFetch(routes: Record<string, string>): typeof fetch {
  return async (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    const body = routes[url] ?? routes["*"];
    if (body === undefined) return new Response("Not Found", { status: 404 });
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
}

export const fetchServingAshbyBoard = fakeFetch({ [ASHBY_BOARD_API]: ashbyBoardFixture });
