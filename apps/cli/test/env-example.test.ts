import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { describe, expect, it } from "vitest";
import { defaultPlugins } from "@job-radar/sources";

describe(".env.example", () => {
  const example = parseEnv(readFileSync(new URL("../../../.env.example", import.meta.url), "utf8"));

  it("lists the environment variable of every credential a plugin declares", () => {
    const declared = defaultPlugins.flatMap(({ credentials }) => credentials.map(({ envVar }) => envVar));
    expect(Object.keys(example).sort()).toEqual([...declared].sort());
  });

  it("holds no values", () => {
    expect(Object.values(example).every((value) => value === "")).toBe(true);
  });
});
