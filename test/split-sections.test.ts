import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitSections } from "../src/index.js";

const invented = readFileSync(new URL("./fixtures/invented-posting.txt", import.meta.url), "utf8");

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

describe("splitSections", () => {
  it("cuts a posting without blank lines into flat sections with kind hints", () => {
    const sections = splitSections(invented);

    expect(sections.map(({ heading, kind }) => [heading, kind])).toEqual([
      ["", "other"],
      ["Here's what you will work on:", "responsibilities"],
      ["Must-haves", "must-have"],
      ["Nice-to-haves", "nice-to-have"],
      ["Why join us?", "about-company"],
      ["Benefits", "benefits"],
    ]);
    expect(sections[0]?.text).toMatch(/^Building the future of shared mobility\./);
    expect(sections[0]?.text).toMatch(/lead the Fleet Tools team/);
    expect(sections[2]?.text).toMatch(/^🌱 People leadership: /);
    expect(sections[2]?.text).not.toMatch(/TypeScript/);
    expect(sections[3]?.text).toMatch(/^🧩 TypeScript: /);
    expect(sections[5]?.text).toMatch(/^Time off 🏖️ – 28 days/);
  });

  it("keeps sentence-like sub-headings inside the section they belong to", () => {
    const work = splitSections(invented).find(({ heading }) => heading.startsWith("Here's what"));
    expect(work?.text).toContain("Plan rebalancing routes for large fleets");
    expect(work?.text).toContain("Grow the team");
  });

  it("drops a heading that has no text of its own", () => {
    expect(splitSections(invented).map(({ heading }) => heading)).not.toContain("REQUIREMENTS");
  });

  it("loses no text: only the empty heading line is missing from the joined sections", () => {
    const joined = splitSections(invented)
      .flatMap(({ heading, text }) => [heading, text])
      .join("\n");
    const original = words(invented.replace(/^REQUIREMENTS$/m, ""));
    expect(words(joined)).toEqual(original);
  });

  it("returns one section with the whole text when there is no heading", () => {
    const text = "We build things.\nYou will help us build more things.";
    expect(splitSections(text)).toEqual([{ heading: "", kind: "other", text }]);
  });

  it.each([[""], ["  \n\n  "]])("returns no sections for empty text %j", (text) => {
    expect(splitSections(text)).toEqual([]);
  });

  it("starts with an unnamed section for text before the first heading", () => {
    const sections = splitSections("Intro line.\nBenefits\nFree lunch.");
    expect(sections).toEqual([
      { heading: "", kind: "other", text: "Intro line." },
      { heading: "Benefits", kind: "benefits", text: "Free lunch." },
    ]);
  });

  it("recognizes a short line that ends with a colon as a heading and keeps unknown ones as other", () => {
    expect(splitSections("What we value:\nHonesty.")).toEqual([
      { heading: "What we value:", kind: "other", text: "Honesty." },
    ]);
  });

  it("recognizes a short line in capital letters as a heading", () => {
    expect(splitSections("ROLE OVERVIEW\nYou will lead a team.")).toEqual([
      { heading: "ROLE OVERVIEW", kind: "other", text: "You will lead a team." },
    ]);
  });

  it("does not treat a long sentence in capital letters as a heading", () => {
    const text = "THIS IS A VERY LONG SENTENCE THAT HAPPENS TO BE TYPED IN CAPITAL LETTERS ONLY\nMore text.";
    expect(splitSections(text)).toEqual([{ heading: "", kind: "other", text }]);
  });

  it("keeps repeated headings as separate sections", () => {
    const sections = splitSections("Benefits\nOne.\nBenefits\nTwo.");
    expect(sections.map(({ text }) => text)).toEqual(["One.", "Two."]);
  });

  it("handles Windows line endings", () => {
    const sections = splitSections("Benefits\r\nFree lunch.\r\nNice-to-haves\r\nRust.");
    expect(sections.map(({ heading, text }) => [heading, text])).toEqual([
      ["Benefits", "Free lunch."],
      ["Nice-to-haves", "Rust."],
    ]);
  });

  it.each([
    ["Must-haves", "must-have"],
    ["Must have:", "must-have"],
    ["Nice to have", "nice-to-have"],
    ["Bonus points", "nice-to-have"],
    ["Requirements", "requirements"],
    ["Qualifications:", "requirements"],
    ["What you bring", "requirements"],
    ["Responsibilities", "responsibilities"],
    ["What you'll do", "responsibilities"],
    ["Here’s how you’ll make an impact:", "responsibilities"],
    ["Benefits", "benefits"],
    ["Perks", "benefits"],
    ["What we offer:", "benefits"],
    ["About us", "about-company"],
    ["Who we are", "about-company"],
    ["Why join us?", "about-company"],
  ])("maps the heading %j to the kind %s", (heading, kind) => {
    expect(splitSections(`${heading}\nSome text.`)[0]).toMatchObject({ kind });
  });
});
