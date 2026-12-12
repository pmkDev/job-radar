import { describe, expect, it } from "vitest";
import { parseCompensation } from "../src/index.js";

/** Invented compensation texts. */
describe("parseCompensation", () => {
  it.each([
    ["EUR 70,000 - 90,000", { min: 70000, max: 90000, currency: "EUR" }],
    ["EUR 70000–90000 (yearly)", { min: 70000, max: 90000, currency: "EUR", period: "year" }],
    ["50000–70000 EUR/year", { min: 50000, max: 70000, currency: "EUR", period: "year" }],
    ["EUR 60,000–80,000 / year", { min: 60000, max: 80000, currency: "EUR", period: "year" }],
    ["€50k - €70k", { min: 50000, max: 70000, currency: "EUR" }],
    ["€80K – €100K • Offers Equity", { min: 80000, max: 100000, currency: "EUR" }],
    ["50-70k EUR", { min: 50000, max: 70000, currency: "EUR" }],
    ["$120,000 to $150,000 per year", { min: 120000, max: 150000, currency: "USD", period: "year" }],
    ["USD 45.5 - 60.75 per hour", { min: 45.5, max: 60.75, currency: "USD", period: "hour" }],
    ["£4,500 a month", { min: 4500, max: 4500, currency: "GBP", period: "month" }],
    ["CHF 8'000 - 9'500 monthly", { min: 8000, max: 9500, currency: "CHF", period: "month" }],
    ["CHF 8\u2019000 - 9\u2019500 monthly", { min: 8000, max: 9500, currency: "CHF", period: "month" }],
    ["50k$ - 70k$", { min: 50000, max: 70000, currency: "USD" }],
    ["starting from EUR 50000 per year", { min: 50000, currency: "EUR", period: "year" }],
    ["EUR 60,000 and 25 days holiday", { min: 60000, max: 60000, currency: "EUR" }],
    ["CA$90k per year", { min: 90000, max: 90000, currency: "CAD", period: "year" }],
  ])("reads the English text %j", (text, expected) => {
    expect(parseCompensation(text)).toEqual({ kind: "known", ...expected });
  });

  it.each([
    ["60.000 – 75.000 € brutto/Jahr", { min: 60000, max: 75000, currency: "EUR", period: "year" }],
    ["ca. 65.000,50 EUR pro Jahr", { min: 65000.5, max: 65000.5, currency: "EUR", period: "year" }],
    ["3.500 bis 4.200 Euro monatlich", { min: 3500, max: 4200, currency: "EUR", period: "month" }],
    ["15,50 € pro Stunde", { min: 15.5, max: 15.5, currency: "EUR", period: "hour" }],
    ["12,5k € p.a.", { min: 12500, max: 12500, currency: "EUR", period: "year" }],
    ["50 000 - 60 000 EUR Jahresgehalt", { min: 50000, max: 60000, currency: "EUR", period: "year" }],
    ["ab 55.000 € im Jahr", { min: 55000, currency: "EUR", period: "year" }],
    ["bis zu 70.000 EUR", { max: 70000, currency: "EUR" }],
  ])("reads the German text %j", (text, expected) => {
    expect(parseCompensation(text)).toEqual({ kind: "known", ...expected });
  });

  it("reads single values and open ends", () => {
    expect(parseCompensation("60000 EUR/year")).toEqual({ kind: "known", min: 60000, max: 60000, currency: "EUR", period: "year" });
    expect(parseCompensation("from 45000 EUR/year")).toEqual({ kind: "known", min: 45000, currency: "EUR", period: "year" });
    expect(parseCompensation("up to 70000 EUR yearly")).toEqual({ kind: "known", max: 70000, currency: "EUR", period: "year" });
  });

  it("leaves out the currency and the period the text does not state", () => {
    expect(parseCompensation("60k")).toEqual({ kind: "known", min: 60000, max: 60000 });
    expect(parseCompensation("50000-70000 per year")).toEqual({ kind: "known", min: 50000, max: 70000, period: "year" });
  });

  it("keeps the period as stated and never converts", () => {
    const monthly = parseCompensation("EUR 5,000 per month");
    expect(monthly).toEqual({ kind: "known", min: 5000, max: 5000, currency: "EUR", period: "month" });
    expect(parseCompensation("EUR 30 / hour")).toMatchObject({ min: 30, max: 30, period: "hour" });
  });

  it("does not take a percentage without a sign for part of the pay", () => {
    expect(parseCompensation("60000 per year plus 10% bonus")).toEqual({ kind: "known", min: 60000, max: 60000, period: "year" });
    expect(parseCompensation("60000 per year plus 7.5% bonus")).toEqual({ kind: "known", min: 60000, max: 60000, period: "year" });
  });

  it("does not take a percentage or a bonus note for pay", () => {
    expect(parseCompensation("EUR 60,000 - 70,000 per year plus 10% bonus")).toEqual({ kind: "known", min: 60000, max: 70000, currency: "EUR", period: "year" });
  });

  it("is not confused by hours per week", () => {
    expect(parseCompensation("EUR 60,000 - 70,000, 40 hours/week")).toEqual({ kind: "known", min: 60000, max: 70000, currency: "EUR" });
    expect(parseCompensation("60.000 EUR pro Jahr, 40 Stunden pro Woche")).toEqual({ kind: "known", min: 60000, max: 60000, currency: "EUR", period: "year" });
    expect(parseCompensation("EUR 900 per week, 40 hours/week")).toEqual({ kind: "unknown" });
  });

  it("does not make a range of amounts that differ by orders of magnitude", () => {
    expect(parseCompensation("EUR 60,000 und 70 Tage Urlaub")).toEqual({ kind: "known", min: 60000, max: 60000, currency: "EUR" });
    expect(parseCompensation("EUR 60,000 and 1,000,000 customers")).toMatchObject({ min: 60000, max: 60000 });
    expect(parseCompensation("EUR 10 - 100 per hour")).toMatchObject({ min: 10, max: 100, period: "hour" });
    expect(parseCompensation("EUR 60 - 70,000")).toEqual({ kind: "unknown" });
  });

  it.each([
    "",
    "Competitive",
    "Attractive salary depending on experience",
    "Verhandlungssache",
    "70000",
    "50-70",
    "45.5 – 60.75 USD; 50,000 – 70,000 GBP",
    "EUR 60,000 per year or EUR 5,000 per month",
    "EUR 60,000 - 70,000 (up to EUR 80,000 with bonus)",
    "EUR 900 per week",
    "5 years of experience",
    "EUR 90,000 - 60,000",
  ])("is unknown for %j", (text) => {
    expect(parseCompensation(text)).toEqual({ kind: "unknown" });
  });
});
