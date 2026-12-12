import { describe, expect, it } from "vitest";
import {
  applicationFor,
  applicationStatus,
  applicationDisplayStatus,
  DEFAULT_NO_ANSWER_DAYS,
  daysBetween,
  isNoAnswerPeriod,
  lastEventOn,
  parseApplication,
  withEventAdded,
  type Application,
  type ApplicationEventKind,
  type PostingSnapshot,
} from "@job-radar/core";

const posting: Omit<PostingSnapshot, "text"> = { id: "fakeboard:p1", sourceId: "fakeboard", source: "Fake Board", company: "Acme Widgets", title: "Platform Engineer", locations: ["Berlin"], workModel: "hybrid", remote: false };
const applied = (appliedOn = "2026-11-01"): Application => applicationFor({ snapshot: posting, text: "Build the platform.", appliedOn });
const history = (...events: [ApplicationEventKind, string][]): Application => events.reduce((current, [kind, on]) => withEventAdded(current, { kind, on }), applied());

describe("days between two days", () => {
  it("counts whole calendar days, across months, leap days and years", () => {
    expect(daysBetween("2026-12-01", "2026-12-01")).toBe(0);
    expect(daysBetween("2026-12-01", "2026-12-31")).toBe(30);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-12-31", "2026-12-01")).toBe(-30);
  });
});

describe("the display status of an application", () => {
  it("is the real status while the last event is not older than the period", () => {
    // 30 days after the application, exactly at the period: not older than it.
    expect(applicationDisplayStatus(applied("2026-11-01"), "2026-12-01", 30)).toBe("applied");
    expect(applicationDisplayStatus(applied("2026-11-01"), "2026-11-15", 30)).toBe("applied");
  });

  it("is no answer once the last event is older than the period", () => {
    expect(applicationDisplayStatus(applied("2026-11-01"), "2026-12-02", 30)).toBe("no-answer");
    expect(applicationDisplayStatus(applied("2026-11-01"), "2026-12-01", 29)).toBe("no-answer");
  });

  it("counts from the last event, not from the day of application", () => {
    const acknowledged = history(["acknowledged", "2026-11-20"]);
    expect(applicationDisplayStatus(acknowledged, "2026-12-20", 30)).toBe("acknowledged");
    expect(applicationDisplayStatus(acknowledged, "2026-12-21", 30)).toBe("no-answer");
  });

  it("is no answer after an acknowledgement and nothing more", () => {
    expect(applicationDisplayStatus(history(["acknowledged", "2026-11-03"]), "2026-12-20", 30)).toBe("no-answer");
  });

  it("is overdue, never no answer, after an invitation", () => {
    const invited = history(["acknowledged", "2026-11-03"], ["invitation", "2026-11-10"]);
    expect(applicationDisplayStatus(invited, "2026-12-10", 30)).toBe("invitation");
    expect(applicationDisplayStatus(invited, "2026-12-11", 30)).toBe("overdue");
    expect(applicationDisplayStatus(invited, "2027-06-01", 30)).toBe("overdue");
  });

  it("is overdue after an interview that followed the invitation", () => {
    const interviewed = history(["invitation", "2026-11-10"], ["interview", "2026-11-15"]);
    expect(applicationDisplayStatus(interviewed, "2026-12-15", 30)).toBe("interview");
    expect(applicationDisplayStatus(interviewed, "2026-12-16", 30)).toBe("overdue");
  });

  it.each(["rejection", "offer"] as const)("is neither after a %s, however long ago", (kind) => {
    expect(applicationDisplayStatus(history([kind, "2026-11-05"]), "2027-06-01", 30)).toBe(kind);
    expect(applicationDisplayStatus(history(["invitation", "2026-11-03"], [kind, "2026-11-05"]), "2027-06-01", 30)).toBe(kind);
  });

  it("shows the real status again when an event is added to a no-answer or overdue application", () => {
    const silent = history(["acknowledged", "2026-11-03"]);
    expect(applicationDisplayStatus(silent, "2026-12-20", 30)).toBe("no-answer");
    const answered = withEventAdded(silent, { kind: "invitation", on: "2026-12-18" });
    expect(applicationDisplayStatus(answered, "2026-12-20", 30)).toBe("invitation");

    const overdue = history(["invitation", "2026-11-03"]);
    expect(applicationDisplayStatus(overdue, "2026-12-20", 30)).toBe("overdue");
    expect(applicationDisplayStatus(withEventAdded(overdue, { kind: "interview", on: "2026-12-19" }), "2026-12-20", 30)).toBe("interview");
  });

  it("changes with the period and leaves the stored application as it was", () => {
    const silent = history(["acknowledged", "2026-11-03"]);
    const before = JSON.stringify(silent);
    expect(applicationDisplayStatus(silent, "2026-12-01", 30)).toBe("acknowledged");
    expect(applicationDisplayStatus(silent, "2026-12-01", 14)).toBe("no-answer");
    expect(applicationDisplayStatus(silent, "2026-12-01", 60)).toBe("acknowledged");
    expect(JSON.stringify(silent)).toBe(before);
    expect(applicationStatus(silent)).toBe("acknowledged");
  });

  it("is the real status for a last event in the future of today", () => {
    expect(applicationDisplayStatus(history(["acknowledged", "2026-12-25"]), "2026-12-20", 30)).toBe("acknowledged");
  });

  it("ignores a no-answer event stored by an earlier version: it neither sets nor hides the real status", () => {
    const legacy = parseApplication({ ...history(["invitation", "2026-11-03"]), events: [...history(["invitation", "2026-11-03"]).events, { kind: "no-answer", on: "2026-11-04" }] });
    expect(applicationStatus(legacy)).toBe("invitation");
    expect(lastEventOn(legacy)).toBe("2026-11-03");
    expect(applicationDisplayStatus(legacy, "2026-11-10", 30)).toBe("invitation");
    expect(applicationDisplayStatus(legacy, "2026-12-20", 30)).toBe("overdue");
  });

  it("refuses a period that is not a positive whole number of days", () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => applicationDisplayStatus(applied(), "2026-12-01", bad)).toThrowError(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });
});

describe("the no-answer period", () => {
  it("is 30 days unless the user chose another", () => {
    expect(DEFAULT_NO_ANSWER_DAYS).toBe(30);
  });

  it("accepts only a positive whole number of days", () => {
    for (const good of [1, 30, 365]) expect(isNoAnswerPeriod(good)).toBe(true);
    for (const bad of [0, -5, 2.5, Number.NaN, Number.POSITIVE_INFINITY, "30", null, undefined]) expect(isNoAnswerPeriod(bad)).toBe(false);
  });
});
