import { findCompany, type SourcePlugin, type Transport } from "@job-radar/core";
import { table } from "./table.js";

export interface FindIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  plugins: readonly SourcePlugin[];
  transport: Transport;
}

/**
 * Prints the boards that have jobs for `query` (a company name, a slug or a board URL): system id as
 * the company list takes it, slug, the company's name on the board and the number of jobs. Probes
 * that failed go to stderr. Exit code 1 when no board has jobs.
 */
export async function runFind(query: string, io: FindIo): Promise<number> {
  const { boards, failures } = await findCompany(query, { plugins: io.plugins, transport: io.transport });
  for (const { system, slug, code, message } of failures) io.stderr(`note: ${system} "${slug}" could not be checked (${code}): ${message}\n`);
  const incomplete = failures.length > 0 ? "\nResult may be incomplete: some boards could not be checked (see notes above).\n" : "";
  if (boards.length === 0) {
    io.stdout(`No board with open jobs found for "${query}".\n${incomplete}`);
    return 1;
  }
  const rows = [["System", "Slug", "Name", "Jobs"], ...boards.map(({ system, slug, name, jobs }) => [system, slug, name, String(jobs)])];
  io.stdout(`${table(rows)}\n\nAdd a board to your company list with its system and slug.\n${incomplete}`);
  return 0;
}
