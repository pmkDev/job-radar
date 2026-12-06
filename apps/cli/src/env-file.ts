import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { invalidConfig } from "./local-file.js";

const PLAIN_VALUE = /^[A-Za-z0-9._~+/:@%-]*$/;

/** The text after `NAME=`, quoted so that Node's env-file parser reads the value back unchanged; undefined if no quoting can. */
function quoted(value: string): string | undefined {
  if (PLAIN_VALUE.test(value)) return value;
  if (/[\r\n]/.test(value)) return undefined;
  for (const quote of ["'", '"', "`"]) if (!value.includes(quote) && !(quote === '"' && value.includes("\\"))) return `${quote}${value}${quote}`;
  return undefined;
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * Sets the given variables in the environment file and leaves every other line, comments included,
 * as it is. The file and its directory are created when needed; the file is readable by its owner
 * only. The write goes through a temporary file, so a failure never leaves half a file. Errors never
 * contain a value.
 */
export async function saveEnvValues(path: string, values: Readonly<Record<string, string>>): Promise<void> {
  const lines = new Map<string, string>();
  for (const [name, value] of Object.entries(values)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw invalidConfig(`${JSON.stringify(name)} is not a valid environment variable name`);
    const text = quoted(value);
    if (text === undefined) throw invalidConfig(`The value for ${name} cannot be stored in an environment file (line break or all quote characters)`);
    lines.set(name, `${name}=${text}`);
  }

  let current = "";
  try {
    current = await readFile(path, "utf8");
  } catch (error) {
    if (!isMissingFile(error)) throw invalidConfig(`Could not read the environment file ${path}`);
  }
  const written = new Set<string>();
  const kept = current === "" ? [] : current.replace(/\n$/, "").split("\n");
  const updated = kept.map((line) => {
    const name = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
    const replacement = name === undefined ? undefined : lines.get(name);
    if (name === undefined || replacement === undefined) return line;
    written.add(name);
    return replacement;
  });
  for (const [name, line] of lines) if (!written.has(name)) updated.push(line);

  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(temporary, `${updated.join("\n")}\n`, { mode: 0o600 });
    await chmod(temporary, 0o600);
    await rename(temporary, path);
  } catch {
    await rm(temporary, { force: true });
    throw invalidConfig(`Could not write the environment file ${path}`);
  }
}
