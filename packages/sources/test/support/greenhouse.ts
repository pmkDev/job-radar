import { readFileSync } from "node:fs";

/**
 * Invented Greenhouse responses with the structure of the real Job Board API (see
 * ../fixtures/README.md), for the tests of this package only.
 */
const boardText = readFileSync(new URL("../fixtures/greenhouse-board.json", import.meta.url), "utf8");
const jobText = readFileSync(new URL("../fixtures/greenhouse-job.json", import.meta.url), "utf8");

interface GreenhouseBoardFixture {
  jobs: [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>];
  meta: { total: number };
}

/** A fresh copy of the fixture board, safe to change in a test. */
export function greenhouseBoard(): GreenhouseBoardFixture {
  return JSON.parse(boardText) as GreenhouseBoardFixture;
}

export function greenhouseJob(): Record<string, unknown> {
  return JSON.parse(jobText) as Record<string, unknown>;
}

export const GREENHOUSE_BOARD_API = "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs?pay_transparency=true";
export const GREENHOUSE_JOB_API = "https://boards-api.greenhouse.io/v1/boards/exampleco/jobs/1000000001";
export const greenhouseRoutes = { [GREENHOUSE_BOARD_API]: boardText, [GREENHOUSE_JOB_API]: jobText };
export const greenhousePostingUrl = "https://job-boards.greenhouse.io/exampleco/jobs/1000000001";
