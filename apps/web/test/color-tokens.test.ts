import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = fileURLToPath(new URL("../src", import.meta.url));
const read = (name: string) => readFileSync(join(src, name), "utf8");

const TOKENS = [
  "page", "surface", "ink", "muted", "line", "chip", "accent", "accent-soft", "on-accent",
  ...[10, 20, 30, 40, 50, 60, 70, 80, 90].map((step) => `gray-${step}`),
  ...[20, 50, 100].map((step) => `green-${step}`),
  ...[20, 50, 100].map((step) => `orange-${step}`),
  ...[10, 50, 100].map((step) => `red-${step}`),
];
const SCHEMES = { paper: ':root[data-scheme="paper"]', dark: ':root[data-scheme="dark"]' } as const;

/** The declarations of the block whose selector list contains `selector`, as custom property to raw value. */
function declarationsOf(css: string, selector: string): Map<string, string> {
  const block = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((match) => match[1]!.split(",").some((part) => part.trim() === selector));
  if (!block) throw new Error(`No block for ${selector}`);
  return new Map([...block[2]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]));
}

/** A scheme's tokens with `var(--other)` references resolved. */
function palette(scheme: keyof typeof SCHEMES): Record<string, string> {
  const declared = declarationsOf(read("color-schemes.css"), SCHEMES[scheme]);
  const valueOf = (name: string): string => {
    const raw = declared.get(`--${name}`);
    if (raw === undefined) throw new Error(`${scheme} lacks --${name}`);
    const reference = /^var\(--([\w-]+)\)$/.exec(raw);
    return reference ? valueOf(reference[1]!) : raw;
  };
  return Object.fromEntries(TOKENS.map((token) => [token, valueOf(token)]));
}

function luminance(hex: string): number {
  const value = parseInt(hex.slice(1), 16);
  const [red, green, blue] = [value >> 16, (value >> 8) & 255, value & 255].map((channel) => {
    const unit = channel / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light! + 0.05) / (dark! + 0.05);
}

describe.each(Object.keys(SCHEMES) as (keyof typeof SCHEMES)[])("the %s scheme", (scheme) => {
  const colours = palette(scheme);

  it("gives every token a colour", () => {
    for (const token of TOKENS) expect(colours[token], token).toMatch(/^#[0-9a-f]{6}$/);
  });

  it.each(["page", "surface", "chip"])("meets AA (4.5:1) for text on the %s", (ground) => {
    const texts = ["ink", "muted", "accent", "green-100", "orange-100", "red-100"];
    for (const text of texts) expect(contrast(colours[text]!, colours[ground]!), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });

  it("meets AA for text on the state tints and the soft accent", () => {
    const pairs = [["green-100", "green-20"], ["orange-100", "orange-20"], ["red-100", "red-10"], ["ink", "accent-soft"], ["on-accent", "accent"], ["ink", "green-20"], ["ink", "red-10"], ["green-100", "surface"], ["red-100", "surface"]] as const;
    for (const [text, ground] of pairs) expect(contrast(colours[text]!, colours[ground]!), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });

  it("meets AA (3:1) for the border of an input and the state colours as marks", () => {
    for (const ground of ["page", "surface"]) {
      for (const mark of ["gray-70", "accent", "green-50", "orange-50", "red-50"]) {
        expect(contrast(colours[mark]!, colours[ground]!), `${mark} on ${ground}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe("the styles", () => {
  const stylesheets = ["styles.css", "components/setup.css"];

  it.each(stylesheets)("%s holds no colour value, only tokens", (name) => {
    const css = read(name).replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|light-dark)\(/i);
    expect(css).not.toMatch(/(?:color|background|border[\w-]*|outline[\w-]*|fill|stroke)\s*:[^;{}]*(?<![-\w])(?:white|black|red|green|blue|gray|grey|orange|yellow)(?![-\w])/i);
  });

  it("uses only tokens that a scheme defines", () => {
    const defined = new Set([...declarationsOf(read("color-schemes.css"), SCHEMES.paper).keys()]);
    const used = stylesheets.flatMap((name) => [...read(name).matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]!));
    expect(used.filter((name) => !defined.has(name))).toEqual([]);
  });

  it("has no other stylesheet in the app", () => {
    const sheets = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css"));
    expect(sheets.sort()).toEqual(["color-schemes.css", "components/setup.css", "styles.css"]);
  });

  it("sets headings and the reading class in the scheme's reading face, a sans in both schemes with no web font", () => {
    for (const scheme of Object.values(SCHEMES)) {
      expect(declarationsOf(read("color-schemes.css"), scheme).get("--font-reading")).toMatch(/sans-serif$|^var\(--font-body\)$/);
    }
    expect(read("styles.css")).toMatch(/h1,\s*h2,\s*h3,\s*\.reading\s*\{\s*font-family:\s*var\(--font-reading\)/);
    expect(read("color-schemes.css") + read("styles.css")).not.toMatch(/@font-face|fonts\.googleapis/);
  });
});
