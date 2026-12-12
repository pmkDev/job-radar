import { JobRadarError } from "./errors.js";

/**
 * Splits a text into overlapping chunks of words for the dense stage. Pure: it knows no language and no model.
 *
 * A word is a run of non-whitespace characters. A chunk holds `size` words (the last one fewer), and the next chunk
 * starts `size - overlap` words after the previous one, so neighbours share `overlap` words. The words of a chunk are
 * joined with single spaces. An empty or whitespace-only text has no chunk; a text of at most `size` words is one chunk.
 */
export interface ChunkingOptions {
  /** Words per chunk, a whole number of 1 or more. */
  size: number;
  /** Words that two neighbouring chunks share, a whole number from 0 to `size - 1`. */
  overlap: number;
}

export const DEFAULT_CHUNKING: ChunkingOptions = { size: 120, overlap: 20 };

/** Checks the options and throws `INVALID_CONFIG` for a size below 1 or an overlap that is not smaller than the size. */
export function checkChunking({ size, overlap }: ChunkingOptions): ChunkingOptions {
  if (!Number.isInteger(size) || size < 1) throw new JobRadarError("INVALID_CONFIG", `The chunk size must be a whole number of 1 or more, not ${size}`);
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= size) {
    throw new JobRadarError("INVALID_CONFIG", `The chunk overlap must be a whole number from 0 to ${size - 1} (less than the chunk size), not ${overlap}`);
  }
  return { size, overlap };
}

export function chunkText(text: string, options: ChunkingOptions = DEFAULT_CHUNKING): string[] {
  const { size, overlap } = checkChunking(options);
  const words = text.split(/\s+/).filter((word) => word !== "");
  const chunks: string[] = [];
  for (let start = 0; start < words.length; start += size - overlap) {
    chunks.push(words.slice(start, start + size).join(" "));
    // The chunk that reaches the end of the text is the last one; another would only repeat its tail.
    if (start + size >= words.length) break;
  }
  return chunks;
}
