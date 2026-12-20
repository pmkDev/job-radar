import type { RateLimiter } from "./proxy.js";

export interface MemoryRateLimiterOptions {
  /** Requests per key and window. Defaults to 60, like the Worker's binding. */
  limit?: number;
  /** The window in milliseconds. Defaults to one minute. */
  windowMs?: number;
  /** The most keys kept at once; when more arrive, the ones whose window began first are dropped. Defaults to 10,000. */
  maxKeys?: number;
  /** The clock, in milliseconds; for tests. */
  now?: () => number;
}

interface Window {
  start: number;
  count: number;
}

/**
 * A rate limiter in the memory of the process, with the interface of Cloudflare's `RATE_LIMITER` binding: a fixed
 * window per key. It keeps only a count and the start of the window per key, nothing else, and never writes them
 * anywhere. A restart forgets them. The memory is bounded: expired windows are dropped as new ones begin, and above
 * `maxKeys` the oldest windows go first (their clients get a fresh window, which costs the limit nothing but precision).
 */
export function memoryRateLimiter({ limit = 60, windowMs = 60_000, maxKeys = 10_000, now = Date.now }: MemoryRateLimiterOptions = {}): RateLimiter {
  // Insertion order is the order of the windows' start, because a new window deletes the old entry before it adds its own.
  const windows = new Map<string, Window>();

  function dropOld(time: number): void {
    for (const [key, window] of windows) {
      if (time - window.start < windowMs && windows.size <= maxKeys) break;
      windows.delete(key);
    }
  }

  return {
    async limit({ key }) {
      const time = now();
      const current = windows.get(key);
      if (current && time - current.start < windowMs) {
        current.count += 1;
        return { success: current.count <= limit };
      }
      windows.delete(key);
      windows.set(key, { start: time, count: 1 });
      dropOld(time);
      return { success: limit >= 1 };
    },
  };
}
