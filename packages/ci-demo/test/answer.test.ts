import { expect, it } from "vitest";
import { answer } from "../src/index.js";

it("answers", () => {
  expect(answer).toBe(42);
});
