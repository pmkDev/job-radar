import { describe, expect, it } from "vitest";
import { chunkText, DEFAULT_CHUNKING, JobRadarError } from "@job-radar/core";

const words = (count: number): string => Array.from({ length: count }, (_, index) => `w${index + 1}`).join(" ");

describe("chunkText", () => {
  it("gives no chunk for an empty or blank text", () => {
    expect(chunkText("", { size: 3, overlap: 1 })).toEqual([]);
    expect(chunkText(" \n\t ", { size: 3, overlap: 1 })).toEqual([]);
  });

  it("keeps a short text, up to the chunk size, as one chunk with its whitespace normalised", () => {
    expect(chunkText("one  two\nthree", { size: 3, overlap: 1 })).toEqual(["one two three"]);
    expect(chunkText("one two", { size: 5, overlap: 2 })).toEqual(["one two"]);
  });

  it("cuts a long text into chunks that share the overlap and end with the text", () => {
    expect(chunkText(words(7), { size: 3, overlap: 1 })).toEqual(["w1 w2 w3", "w3 w4 w5", "w5 w6 w7"]);
    expect(chunkText(words(8), { size: 3, overlap: 1 })).toEqual(["w1 w2 w3", "w3 w4 w5", "w5 w6 w7", "w7 w8"]);
  });

  it("makes no repeated tail chunk when the last chunk reaches the end exactly", () => {
    expect(chunkText(words(6), { size: 3, overlap: 0 })).toEqual(["w1 w2 w3", "w4 w5 w6"]);
    expect(chunkText(words(4), { size: 2, overlap: 1 })).toEqual(["w1 w2", "w2 w3", "w3 w4"]);
  });

  it("covers every word of the text, whatever size and overlap", () => {
    for (const size of [1, 2, 5, 9]) {
      for (const overlap of [0, 1, size - 1]) {
        if (overlap >= size) continue;
        const covered = new Set(chunkText(words(23), { size, overlap }).flatMap((chunk) => chunk.split(" ")));
        expect(covered.size).toBe(23);
      }
    }
  });

  it("uses the defaults and refuses a size or overlap that does not make sense", () => {
    expect(chunkText(words(3))).toEqual([words(3)]);
    expect(DEFAULT_CHUNKING.overlap).toBeLessThan(DEFAULT_CHUNKING.size);
    for (const bad of [{ size: 0, overlap: 0 }, { size: 2.5, overlap: 0 }, { size: 3, overlap: 3 }, { size: 3, overlap: -1 }, { size: 3, overlap: 0.5 }]) {
      expect(() => chunkText("a b c d", bad)).toThrow(JobRadarError);
      expect(() => chunkText("a b c d", bad)).toThrow(expect.objectContaining({ code: "INVALID_CONFIG" }));
    }
  });
});
