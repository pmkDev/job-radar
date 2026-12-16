import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(new URL("..", import.meta.url).pathname);

/** The relative file links `[text](path)` and `[text](path#anchor)` of a Markdown file; web links and bare anchors are not files. */
function fileLinks(file: string): string[] {
  const text = readFileSync(resolve(root, file), "utf8");
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((match) => match[1] ?? "")
    .filter((link) => !/^[a-z][a-z0-9+.-]*:/i.test(link) && !link.startsWith("#"))
    .map((link) => link.split("#")[0] ?? "");
}

describe("documentation links", () => {
  for (const file of ["README.md", "ROADMAP.md", "docs/ai-features.md", "apps/web/README.md", "apps/eval/README.md"]) {
    it(`${file} links only to files that exist`, () => {
      for (const link of fileLinks(file)) expect(existsSync(resolve(root, dirname(file), link)), `${file} -> ${link}`).toBe(true);
    });
  }

  it("the AI features reference names the eval README and the pin guard script it describes", () => {
    const reference = readFileSync(resolve(root, "docs/ai-features.md"), "utf8");
    expect(reference).toContain("[`apps/eval`](../apps/eval/README.md)");
    expect(existsSync(resolve(root, "scripts/pin-guard.ts"))).toBe(true);
    expect(existsSync(resolve(root, "apps/eval/src/baseline.ts"))).toBe(true);
    expect(existsSync(resolve(root, "test/pin-guard.test.ts"))).toBe(true);
    expect(JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).scripts["pin:guard"]).toBeDefined();
  });
});
