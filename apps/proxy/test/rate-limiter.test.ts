import { describe, expect, it } from "vitest";
import { memoryRateLimiter } from "../src/rate-limiter.js";

describe("memory rate limiter", () => {
  it("lets 60 requests per key and minute through by default, then refuses, and counts each key apart", async () => {
    const limiter = memoryRateLimiter();
    const results: boolean[] = [];
    for (let i = 0; i < 62; i++) results.push((await limiter.limit({ key: "192.0.2.1" })).success);
    expect(results.filter(Boolean)).toHaveLength(60);
    expect(results.slice(60)).toEqual([false, false]);
    expect((await limiter.limit({ key: "192.0.2.2" })).success).toBe(true);
  });

  it("starts a new window after the period", async () => {
    let time = 1_000;
    const limiter = memoryRateLimiter({ limit: 2, windowMs: 60_000, now: () => time });
    const first = [await limiter.limit({ key: "a" }), await limiter.limit({ key: "a" }), await limiter.limit({ key: "a" })].map(({ success }) => success);
    expect(first).toEqual([true, true, false]);
    time += 59_999;
    expect((await limiter.limit({ key: "a" })).success).toBe(false);
    time += 1;
    expect((await limiter.limit({ key: "a" })).success).toBe(true);
  });

  it("keeps a bounded number of keys: expired windows go, then the oldest, and a dropped client starts fresh", async () => {
    let time = 0;
    const limiter = memoryRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 2, now: () => time });
    await limiter.limit({ key: "a" });
    time = 1;
    await limiter.limit({ key: "b" });
    expect((await limiter.limit({ key: "a" })).success).toBe(false);
    time = 2;
    await limiter.limit({ key: "c" });
    // "a" is the oldest window and was dropped to make room.
    expect((await limiter.limit({ key: "a" })).success).toBe(true);
    time = 120_000;
    await limiter.limit({ key: "d" });
    expect((await limiter.limit({ key: "d" })).success).toBe(false);
  });
});
