import { readFileSync } from "node:fs";

/** Invented Workable responses with the structure of the real widget API (see ../fixtures/README.md). */
const listText = readFileSync(new URL("../fixtures/workable-widget.json", import.meta.url), "utf8");
const jobText = readFileSync(new URL("../fixtures/workable-job.json", import.meta.url), "utf8");

interface WorkableListFixture {
  name: string;
  jobs: [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>];
}

/** A fresh copy of the fixture list, safe to change in a test. */
export function workableList(): WorkableListFixture {
  return JSON.parse(listText) as WorkableListFixture;
}

export function workableJob(): Record<string, unknown> {
  return JSON.parse(jobText) as Record<string, unknown>;
}

export const WORKABLE_LIST_API = "https://apply.workable.com/api/v1/widget/accounts/exampleco";
export const WORKABLE_JOB_API = "https://apply.workable.com/api/v2/accounts/exampleco/jobs/AAAA000001";
export const workableRoutes = { [WORKABLE_LIST_API]: listText, [WORKABLE_JOB_API]: jobText };
export const workablePostingUrl = "https://apply.workable.com/exampleco/j/AAAA000001/";
