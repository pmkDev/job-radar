import { describe, expect, it } from "vitest";
import { isSkipWaiting, SKIP_WAITING_MESSAGE } from "../src/service-worker-messages.js";

describe("the message that tells a waiting worker to take over", () => {
  it("is recognised", () => {
    expect(isSkipWaiting(SKIP_WAITING_MESSAGE)).toBe(true);
    expect(isSkipWaiting({ type: "skip-waiting" })).toBe(true);
  });

  it("is the only thing the worker acts on", () => {
    for (const data of [undefined, null, "skip-waiting", 3, {}, { type: "other" }, { type: 1 }]) expect(isSkipWaiting(data)).toBe(false);
  });
});
