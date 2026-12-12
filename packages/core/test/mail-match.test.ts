import { describe, expect, it } from "vitest";
import {
  applicationFor,
  applicationStatus,
  JobRadarError,
  MAX_EXCERPT_CHARS,
  parseApplication,
  rankApplicationsForMail,
  statusForMailClass,
  withEventChanged,
  withMailRecorded,
  type Application,
  type MailSubject,
} from "@job-radar/core";

const application = (id: string, company: string, title: string, appliedOn = "2026-12-01"): Application =>
  applicationFor({ snapshot: { id, sourceId: "fakeboard", source: "Fake Board", company, title, locations: ["Berlin"], workModel: "hybrid", remote: false }, text: "Build things.", appliedOn });

const ids = (query: MailSubject, applications: readonly Application[]) => rankApplicationsForMail(applications, query).map(({ application: { id } }) => id);

const log = [
  application("a1", "Brightloom Example GmbH", "Fleet Tools Lead"),
  application("a2", "Brightloom Example GmbH", "Data Platform Engineer"),
  application("a3", "Northwind Placeholder AG", "Fleet Tools Lead"),
  application("a4", "Quillfeather Sample Ltd", "Site Reliability Engineer"),
];

describe("proposing the application for a mail", () => {
  it("puts the exact company and title first", () => {
    expect(ids({ company: "Brightloom Example GmbH", role: "Fleet Tools Lead" }, log)[0]).toBe("a1");
  });

  it("ignores case, legal forms and accents of the company", () => {
    expect(ids({ company: "BRIGHTLOOM EXAMPLE", role: "Data Platform Engineer" }, log)[0]).toBe("a2");
    expect(ids({ company: "Northwind Placeholder", role: undefined }, log)).toEqual(["a3"]);
  });

  it("finds a near-miss spelling of the company", () => {
    expect(ids({ company: "Brigthloom Example", role: "Fleet Tools Lead" }, log)[0]).toBe("a1");
    expect(ids({ company: "Quilfeather Sample", role: "Site Reliability Engineer" }, log)).toEqual(["a4"]);
  });

  it("finds a company named by a part of its name", () => {
    expect(ids({ company: "Brightloom", role: "Fleet Tools Lead" }, log)[0]).toBe("a1");
  });

  it("ranks several applications at one company by the title and keeps them all", () => {
    expect(ids({ company: "Brightloom Example GmbH", role: "Data Platform Engineer" }, log)).toEqual(["a2", "a1"]);
    expect(ids({ company: "Brightloom Example GmbH", role: "Fleet Tools Lead" }, log)).toEqual(["a1", "a2"]);
  });

  it("keeps the newest application first when the mail names the company only", () => {
    const both = [application("old", "Brightloom Example GmbH", "Fleet Tools Lead", "2026-11-01"), application("new", "Brightloom Example GmbH", "Fleet Tools Lead", "2026-12-05")];
    expect(ids({ company: "Brightloom Example" }, both)).toEqual(["new", "old"]);
  });

  it("proposes nothing when no company is plausible, even with the same title", () => {
    expect(ids({ company: "Zephyr Imaginary Works", role: "Fleet Tools Lead" }, log)).toEqual([]);
  });

  it("proposes nothing for a mail that names neither company nor role", () => {
    expect(ids({}, log)).toEqual([]);
    expect(ids({ company: "  ", role: "" }, log)).toEqual([]);
    expect(ids({ company: "Confidential", role: undefined }, log)).toEqual([]);
  });

  it("falls back to the title when the mail names no company, and only when the title is close", () => {
    expect(ids({ role: "Site Reliability Engineer" }, log)).toEqual(["a4"]);
    expect(ids({ role: "Fleet Tools Lead" }, log).sort()).toEqual(["a1", "a3"]);
    expect(ids({ role: "Chief Imagination Officer" }, log)).toEqual([]);
  });

  it("scores between 0 and 1, best first", () => {
    const proposals = rankApplicationsForMail(log, { company: "Brightloom Example GmbH", role: "Fleet Tools Lead" });
    expect(proposals[0]?.score).toBe(1);
    for (const { score } of proposals) expect(score).toBeGreaterThan(0), expect(score).toBeLessThanOrEqual(1);
    expect(proposals.map(({ score }) => score)).toEqual([...proposals.map(({ score }) => score)].sort((a, b) => b - a));
  });

  it("proposes nothing for an empty log", () => {
    expect(ids({ company: "Brightloom Example GmbH" }, [])).toEqual([]);
  });
});

describe("the status a mail class stands for", () => {
  it("maps acknowledgement, invitation and rejection to the matching status", () => {
    expect(statusForMailClass("acknowledgement")).toBe("acknowledged");
    expect(statusForMailClass("invitation")).toBe("invitation");
    expect(statusForMailClass("rejection")).toBe("rejection");
  });

  it("maps question and other to none: they are stored as a note", () => {
    expect(statusForMailClass("question")).toBeUndefined();
    expect(statusForMailClass("other")).toBeUndefined();
  });
});

describe("recording a confirmed mail", () => {
  const base = application("a1", "Brightloom Example GmbH", "Fleet Tools Lead");

  it("adds an event with the day and the excerpt and sets the status", () => {
    const next = withMailRecorded(base, { on: "2026-12-05", status: "invitation", excerpt: "We would like to invite you to an interview.", noteLabel: "Mail" });
    expect(next.events).toEqual([
      { kind: "applied", on: "2026-12-01" },
      { kind: "invitation", on: "2026-12-05", excerpt: "We would like to invite you to an interview." },
    ]);
    expect(applicationStatus(next)).toBe("invitation");
    expect(next.notes).toBe("");
  });

  it("adds an event without an excerpt when none was picked", () => {
    const next = withMailRecorded(base, { on: "2026-12-05", status: "rejection", excerpt: "  ", noteLabel: "Mail" });
    expect(next.events[1]).toEqual({ kind: "rejection", on: "2026-12-05" });
  });

  it("accepts a status the user chose by hand, such as an offer", () => {
    expect(applicationStatus(withMailRecorded(base, { on: "2026-12-05", status: "offer", excerpt: "", noteLabel: "Mail" }))).toBe("offer");
  });

  it("adds a note and no event when the mail is a question or other", () => {
    const next = withMailRecorded(base, { on: "2026-12-05", status: undefined, excerpt: "Could you send your salary range?", noteLabel: "Mail, question" });
    expect(next.events).toEqual(base.events);
    expect(next.notes).toBe("2026-12-05 · Mail, question: Could you send your salary range?");
  });

  it("appends a note to the notes that exist and writes a note without an excerpt as day and label", () => {
    const noted = { ...base, notes: "Spoke to the recruiter." };
    const next = withMailRecorded(noted, { on: "2026-12-05", status: undefined, excerpt: "", noteLabel: "Mail, other" });
    expect(next.notes).toBe("Spoke to the recruiter.\n2026-12-05 · Mail, other");
  });

  it("redacts the excerpt once more, so that no address or number is stored", () => {
    const next = withMailRecorded(base, { on: "2026-12-05", status: "acknowledged", excerpt: "Write to erika.example@example.com or call +49 30 1234567.", noteLabel: "Mail" });
    const kept = next.events[1]?.excerpt ?? "";
    expect(kept).not.toContain("erika.example@example.com");
    expect(kept).not.toContain("1234567");
  });

  it("refuses an excerpt that is too long, a day that does not exist and one before the application, changing nothing", () => {
    const attempt = (change: object) => () => withMailRecorded(base, { on: "2026-12-05", status: "acknowledged", excerpt: "", noteLabel: "Mail", ...change });
    for (const failing of [attempt({ excerpt: "x".repeat(MAX_EXCERPT_CHARS + 1) }), attempt({ on: "2026-02-30" }), attempt({ on: "2026-11-30" }), attempt({ status: undefined, on: "soon" })]) {
      expect(failing).toThrow(JobRadarError);
      expect(() => failing()).toThrowError(expect.objectContaining({ code: "INVALID_APPLICATION" }));
    }
    expect(base.events).toHaveLength(1);
  });

  it("keeps the excerpt of an event when its day or kind is edited", () => {
    const recorded = withMailRecorded(base, { on: "2026-12-05", status: "acknowledged", excerpt: "Thank you for applying.", noteLabel: "Mail" });
    const edited = withEventChanged(recorded, 1, { kind: "acknowledged", on: "2026-12-06" });
    expect(edited.events[1]).toEqual({ kind: "acknowledged", on: "2026-12-06", excerpt: "Thank you for applying." });
  });

  it("survives parsing: an event holds the kind, the day and the excerpt and nothing else", () => {
    const recorded = withMailRecorded(base, { on: "2026-12-05", status: "acknowledged", excerpt: "Thank you for applying.", noteLabel: "Mail" });
    expect(parseApplication(JSON.parse(JSON.stringify(recorded)))).toEqual(recorded);
    const withExtra = { ...recorded, events: [recorded.events[0], { ...recorded.events[1], body: "the whole mail" }] };
    expect(() => parseApplication(withExtra)).toThrowError(expect.objectContaining({ code: "INVALID_APPLICATION" }));
    const blank = { ...recorded, events: [recorded.events[0], { kind: "acknowledged", on: "2026-12-05", excerpt: 4 }] };
    expect(() => parseApplication(blank)).toThrowError(expect.objectContaining({ code: "INVALID_APPLICATION" }));
  });
});
