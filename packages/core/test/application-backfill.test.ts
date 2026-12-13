import { describe, expect, it } from "vitest";
import { applicationStatus, backfilledApplication, BACKFILL_SOURCE_ID, isBackfilled, parseApplication, type BackfillInput } from "@job-radar/core";

const input = (overrides: Partial<BackfillInput> = {}): BackfillInput => ({
  company: "Acme Widgets",
  title: "Platform Engineer",
  url: "https://careers.example.invalid/jobs/42",
  appliedOn: "2026-10-05",
  text: "Build the platform.\n- TypeScript",
  ...overrides,
});

function made(overrides: Partial<BackfillInput> = {}, id = "backfill:one") {
  const result = backfilledApplication(input(overrides), id);
  if (!result.ok) throw new Error(`Expected an application, got ${JSON.stringify(result.problems)}`);
  return result.application;
}

const problems = (overrides: Partial<BackfillInput>) => {
  const result = backfilledApplication(input(overrides), "backfill:one");
  return result.ok ? undefined : result.problems;
};

describe("an application backfilled from the form", () => {
  it("has a snapshot made from the form, no source, and the first event applied on the given day", () => {
    const application = made();
    expect(application.id).toBe("backfill:one");
    expect(application.appliedOn).toBe("2026-10-05");
    expect(application.events).toEqual([{ kind: "applied", on: "2026-10-05" }]);
    expect(application.snapshot).toEqual({
      id: "backfill:one",
      sourceId: BACKFILL_SOURCE_ID,
      source: "",
      company: "Acme Widgets",
      title: "Platform Engineer",
      locations: [],
      workModel: "unknown",
      remote: false,
      url: "https://careers.example.invalid/jobs/42",
      text: "Build the platform.\n- TypeScript",
    });
    expect(application.textMissing).toBe(false);
    expect(application.variantId).toBeUndefined();
    expect(applicationStatus(application)).toBe("applied");
    expect(isBackfilled(application)).toBe(true);
  });

  it("is valid application data, so a backup round trip keeps it", () => {
    const application = made();
    expect(parseApplication(JSON.parse(JSON.stringify(application)))).toEqual(application);
  });

  it("says the text is missing when no text, or only whitespace, was pasted", () => {
    for (const text of ["", "  \n\t "]) {
      const application = made({ text });
      expect(application.textMissing).toBe(true);
      expect(application.snapshot.text).toBe("");
    }
  });

  it("leaves the URL out when none was given", () => {
    expect(made({ url: "  " }).snapshot).not.toHaveProperty("url");
  });

  it("trims company, title and URL but keeps the pasted text as pasted", () => {
    const application = made({ company: "  Acme Widgets ", title: " Platform Engineer\n", url: " http://careers.example.invalid/42 ", text: "  Line one\n\nLine two  " });
    expect([application.snapshot.company, application.snapshot.title, application.snapshot.url]).toEqual(["Acme Widgets", "Platform Engineer", "http://careers.example.invalid/42"]);
    expect(application.snapshot.text).toBe("  Line one\n\nLine two  ");
  });

  it("allows two applications for the same company and title, as separate applications", () => {
    const first = made({}, "backfill:one");
    const second = made({}, "backfill:two");
    expect(first.id).not.toBe(second.id);
    expect([second.snapshot.company, second.snapshot.title]).toEqual([first.snapshot.company, first.snapshot.title]);
  });

  it("is not recognised as backfilled when it comes from a source", () => {
    const application = parseApplication({ ...made(), snapshot: { ...made().snapshot, sourceId: "fakeboard", source: "Fake Board" } });
    expect(isBackfilled(application)).toBe(false);
  });
});

describe("the checks of the backfill form", () => {
  it("requires company, title and day, each with its own problem", () => {
    expect(problems({ company: "", title: "  ", appliedOn: "" })).toEqual({ company: "required", title: "required", appliedOn: "required" });
    expect(problems({ company: "" })).toEqual({ company: "required" });
  });

  it("refuses a day that is not a real day", () => {
    for (const appliedOn of ["2026-02-30", "2026-13-01", "05.10.2026", "yesterday", "2026-1-5"]) expect(problems({ appliedOn })).toEqual({ appliedOn: "invalid-day" });
  });

  it("accepts a leap day only in a leap year", () => {
    expect(problems({ appliedOn: "2024-02-29" })).toBeUndefined();
    expect(problems({ appliedOn: "2026-02-29" })).toEqual({ appliedOn: "invalid-day" });
  });

  it("accepts http and https URLs and refuses everything else", () => {
    expect(problems({ url: "http://careers.example.invalid/x" })).toBeUndefined();
    expect(problems({ url: "HTTPS://careers.example.invalid/x" })).toBeUndefined();
    for (const url of ["javascript:alert(1)", "data:text/html,hi", "ftp://files.example.invalid/x", "careers.example.invalid/x", "https://", "not a url", "mailto:hr@example.invalid"]) {
      expect(problems({ url }), url).toEqual({ url: "not-web-url" });
    }
  });

  it("reports every problem at once", () => {
    expect(problems({ company: "", title: "", url: "ftp://x.example.invalid", appliedOn: "2026-02-30" })).toEqual({ company: "required", title: "required", url: "not-web-url", appliedOn: "invalid-day" });
  });
});
