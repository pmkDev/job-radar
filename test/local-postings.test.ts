import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { splitSections } from "@job-radar/core";

/** Real posting texts stay on this machine: test/local is ignored by git (see packages/core/test/fixtures/README.md). */
const localDir = new URL("./local/", import.meta.url);
const files = existsSync(localDir)
  ? readdirSync(localDir).filter((name) => name.endsWith(".txt")).sort()
  : [];

/** A longer line cannot be a heading, so only a short line may vanish when its heading has no text. */
const MAX_DROPPED_LINE_LENGTH = 60;

function nonEmptyLines(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function countLines(lines: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

/** Lines of `from` that `other` does not cover, counting repeats. */
function linesMissingFrom(from: string[], other: string[]): string[] {
  const available = countLines(other);
  return from.filter((line) => {
    const left = available.get(line) ?? 0;
    if (left === 0) return true;
    available.set(line, left - 1);
    return false;
  });
}

describe("local posting texts (test/local/*.txt)", () => {
  if (files.length === 0) {
    it.skip("no files in test/local: add *.txt posting descriptions to run these checks", () => {});
    return;
  }

  describe.each(files)("%s", (file) => {
    const text = readFileSync(new URL(file, localDir), "utf8");
    const sections = splitSections(text);
    const original = nonEmptyLines(text);
    const rebuilt = sections.flatMap(({ heading, text: body }) => nonEmptyLines(`${heading}\n${body}`));

    it("has at least one section", () => {
      expect(sections.length).toBeGreaterThan(0);
    });

    it("has no empty section", () => {
      expect(sections.filter(({ text: body }) => body.trim() === "")).toEqual([]);
    });

    it("invents no line", () => {
      expect(linesMissingFrom(rebuilt, original)).toEqual([]);
    });

    it("loses no line except short headings without text", () => {
      const lost = linesMissingFrom(original, rebuilt);
      expect(lost.filter((line) => line.length > MAX_DROPPED_LINE_LENGTH)).toEqual([]);
    });

    it("keeps the headings in the order of the text", () => {
      let position = 0;
      for (const { heading } of sections.filter((section) => section.heading !== "")) {
        const found = original.indexOf(heading, position);
        expect(found, `heading ${JSON.stringify(heading)} out of order`).toBeGreaterThanOrEqual(position);
        position = found + 1;
      }
    });
  });
});
