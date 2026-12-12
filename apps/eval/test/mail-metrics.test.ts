import { describe, expect, it } from "vitest";
import { companyMatches, confusionTable, roleMatches, share } from "../src/mail-metrics.js";
import { redactionLeaks } from "../src/mail-redaction-check.js";

describe("mail metrics", () => {
  it("counts the answered class per expected class and the failed ones apart", () => {
    const table = confusionTable([
      { expected: "rejection", predicted: "rejection" },
      { expected: "rejection", predicted: "other" },
      { expected: "rejection", predicted: "other" },
      { expected: "question", predicted: "failed" },
    ]);
    expect(table.rejection).toEqual({ acknowledgement: 0, invitation: 0, rejection: 1, question: 0, other: 2, failed: 0 });
    expect(table.question.failed).toBe(1);
    expect(table.invitation).toEqual({ acknowledgement: 0, invitation: 0, rejection: 0, question: 0, other: 0, failed: 0 });
  });

  it("divides correct by total and says undefined without mails", () => {
    expect(share(3, 4)).toBe(0.75);
    expect(share(0, 0)).toBeUndefined();
  });

  it("takes a company for the expected one regardless of case, legal form and accents, and a short form for another company", () => {
    expect(companyMatches("Brightloom Example GmbH", "BRIGHTLOOM EXAMPLE")).toBe(true);
    expect(companyMatches("Brightloom Example GmbH", "Brightloom")).toBe(false);
    expect(companyMatches("Brightloom Example GmbH", "Northwind Placeholder AG")).toBe(false);
  });

  it("is right to leave a value out when the mail names none, and wrong to invent or to miss one", () => {
    expect(companyMatches(null, undefined)).toBe(true);
    expect(companyMatches(null, "Brightloom")).toBe(false);
    expect(companyMatches("Brightloom", undefined)).toBe(false);
    expect(roleMatches(null, undefined)).toBe(true);
    expect(roleMatches(null, "Fleet Tools Lead")).toBe(false);
    expect(roleMatches("Fleet Tools Lead", undefined)).toBe(false);
  });

  it("ignores case and punctuation of a role but not a different title", () => {
    expect(roleMatches("Backend-Entwickler (m/w/d)", "backend entwickler (m/w/d)")).toBe(true);
    expect(roleMatches("Teamleitung Datenplattform", "Teamleiter Datenplattform")).toBe(false);
  });
});

describe("the redaction check", () => {
  it("finds an email address and a phone number by their shape and a listed string by its text, and names only the kind", () => {
    const leaks = redactionLeaks("Write to someone@example.com or call +44 20 7946 0123, Beispielweg 12.", ["Beispielweg 12", "not there"]);
    expect(leaks).toEqual(["email address", "phone number", "listed string 1"]);
  });

  it("finds a national number with an area code", () => {
    expect(redactionLeaks("Tel. 030 23125 4711", [])).toEqual(["phone number"]);
  });

  it("leaves markers, days, times and reference numbers alone", () => {
    expect(redactionLeaks("Call [phone] or mail [email] on 24.11.2026 at 10:00, ref. 2026-0412, LH-2026-0815.", [])).toEqual([]);
  });
});
