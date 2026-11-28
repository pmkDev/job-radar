import { readFileSync } from "node:fs";

export const ashbyBoardFixture = readFileSync(
  new URL("../fixtures/ashby-board.json", import.meta.url),
  "utf8",
);

/** A fetch that serves fixed bodies by exact URL and answers 404 for anything else. */
export function fakeFetch(routes: Record<string, string>): typeof fetch {
  return async (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    const body = routes[url];
    if (body === undefined) return new Response("Not Found", { status: 404 });
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
}

export const ASHBY_BOARD_API =
  "https://api.ashbyhq.com/posting-api/job-board/Ashby?includeCompensation=true";
