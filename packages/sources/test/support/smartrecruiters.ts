import { readFileSync } from "node:fs";

/**
 * Invented SmartRecruiters responses with the structure of the real Posting API (see
 * ../fixtures/README.md), for the tests of this package only.
 */
const listText = readFileSync(new URL("../fixtures/smartrecruiters-list.json", import.meta.url), "utf8");
const postingText = readFileSync(new URL("../fixtures/smartrecruiters-posting.json", import.meta.url), "utf8");

interface SmartRecruitersListFixture {
  offset: number;
  limit: number;
  totalFound: number;
  content: [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>];
}

/** A fresh copy of the fixture list, safe to change in a test. */
export function smartrecruitersList(): SmartRecruitersListFixture {
  return JSON.parse(listText) as SmartRecruitersListFixture;
}

export function smartrecruitersPosting(): Record<string, unknown> {
  return JSON.parse(postingText) as Record<string, unknown>;
}

const LIST_API = "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings?limit=100&offset=0";
/** The first page of the board, of one country or, without `country`, of all. */
export const SMARTRECRUITERS_LIST_API = (country?: string): string => (country ? `${LIST_API}&country=${country}` : LIST_API);
export const SMARTRECRUITERS_POSTING_API = "https://api.smartrecruiters.com/v1/companies/ExampleCo/postings/700000000000001";
const emptyList = JSON.stringify({ offset: 0, limit: 100, totalFound: 0, content: [] });
export const smartrecruitersRoutes = {
  [SMARTRECRUITERS_LIST_API()]: listText,
  [SMARTRECRUITERS_LIST_API("de")]: listText,
  [SMARTRECRUITERS_LIST_API("at")]: emptyList,
  [SMARTRECRUITERS_LIST_API("ch")]: emptyList,
  [SMARTRECRUITERS_POSTING_API]: postingText,
};
export const smartrecruitersPostingUrl = "https://jobs.smartrecruiters.com/ExampleCo/700000000000001-senior-example-engineer";
