import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { splitSections } from "../src/index.js";

/** Prints heading, kind hint and length of every section of each posting text in test/local. */
const dir = fileURLToPath(new URL("../test/local/", import.meta.url));
const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".txt")).sort() : [];

if (files.length === 0) {
  process.stderr.write("No *.txt files in test/local. Put posting descriptions there (the folder is ignored by git).\n");
  process.exitCode = 1;
} else {
  for (const file of files) {
    const sections = splitSections(readFileSync(join(dir, file), "utf8"));
    process.stdout.write(`\n${file}: ${sections.length} sections\n`);
    for (const { heading, kind, text } of sections) {
      process.stdout.write(`  ${kind.padEnd(16)} ${String(text.length).padStart(5)} chars  ${heading || "(before the first heading)"}\n`);
    }
  }
}
