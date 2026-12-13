import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { fetchTransport, findQuote, htmlToText, JobRadarError, parseResearchDataset, type Transport } from "@job-radar/core";

/**
 * The local citation validity check: for the results of real research runs, opens every cited URL once with a plain
 * request and reports how many quoted texts the page holds. It is for the maintainer's verification only. It does not
 * crawl, follows no link of a page, uses no browser automation and keeps nothing of a page but the verdict (found,
 * not found, unreachable, login needed). It is not part of CI and no workflow runs it; its report stays in the ignored
 * `.job-radar/` folder.
 */

/** Where reports go: inside `.job-radar/`, which git ignores. */
export const DEFAULT_REPORT_DIRECTORY = join(".job-radar", "citation-checks");

/** The verdict for one quote. `unreachable` and `login-required` say nothing about the quote itself. */
export const CITATION_VERDICTS = ["found", "not-found", "unreachable", "login-required"] as const;
export type CitationVerdict = (typeof CITATION_VERDICTS)[number];

export interface CheckedCitation {
  company: string;
  signal: string;
  url: string;
  verdict: CitationVerdict;
}

export interface CitationReport {
  /** `YYYY-MM-DD`, UTC. */
  checkedOn: string;
  /** Different URLs requested: one request each. */
  urls: number;
  quotes: number;
  counts: Record<CitationVerdict, number>;
  /** Found quotes divided by the quotes whose page could be read (found plus not found); null when no page could be read. */
  validityRate: number | null;
  /** One entry per quote, in the order of the research results; no quote and no page text. */
  citations: CheckedCitation[];
}

interface Cited {
  company: string;
  signal: string;
  url: string;
  quote: string;
}

const PASSWORD_FIELD = /<input\b[^>]*\btype\s*=\s*["']?password\b/i;

function citedIn(text: string): Cited[] {
  const dataset = parseResearchDataset(JSON.parse(text) as unknown);
  return dataset.research.flatMap(({ record }) =>
    record.signals.flatMap((signal): Cited[] =>
      signal.state === "known" ? [{ company: record.company, signal: signal.id, url: signal.citation.url, quote: signal.citation.quote }] : [],
    ),
  );
}

/** A stored quote the research cut at its length limit ends with "…"; the cut-off mark is no part of the page. */
function quoteText(quote: string): string {
  return quote.endsWith("…") ? quote.slice(0, -1) : quote;
}

async function pageOf(transport: Transport, url: string): Promise<{ kind: "page"; html: string } | { kind: CitationVerdict & ("unreachable" | "login-required") }> {
  try {
    const response = await transport({ url, method: "GET", headers: { accept: "text/html,application/xhtml+xml" } });
    if (response.status === 401 || response.status === 403) return { kind: "login-required" };
    if (response.status < 200 || response.status >= 300) return { kind: "unreachable" };
    return { kind: "page", html: response.text };
  } catch (error) {
    if (error instanceof JobRadarError) return { kind: "unreachable" };
    throw error;
  }
}

/** Opens every cited URL once (however many quotes cite it) and reports whether each quote is on its page. */
export async function checkCitations(researchText: string, transport: Transport, now: () => Date = () => new Date()): Promise<CitationReport> {
  const cited = citedIn(researchText);
  const pages = new Map<string, Awaited<ReturnType<typeof pageOf>>>();
  for (const { url } of cited) {
    if (!pages.has(url)) pages.set(url, await pageOf(transport, url));
  }
  const citations = cited.map(({ company, signal, url, quote }): CheckedCitation => {
    const page = pages.get(url);
    if (page === undefined || page.kind !== "page") return { company, signal, url, verdict: page?.kind ?? "unreachable" };
    if (findQuote(htmlToText(page.html), quoteText(quote)) !== null) return { company, signal, url, verdict: "found" };
    return { company, signal, url, verdict: PASSWORD_FIELD.test(page.html) ? "login-required" : "not-found" };
  });
  const counts: Record<CitationVerdict, number> = { found: 0, "not-found": 0, unreachable: 0, "login-required": 0 };
  for (const { verdict } of citations) counts[verdict] += 1;
  const readable = counts.found + counts["not-found"];
  return {
    checkedOn: now().toISOString().slice(0, 10),
    urls: pages.size,
    quotes: citations.length,
    counts,
    validityRate: readable === 0 ? null : counts.found / readable,
    citations,
  };
}

/** The report as the lines the run prints. */
export function formatCitationReport(report: CitationReport, reportFile: string): string {
  const { counts } = report;
  const rate = report.validityRate === null ? "n/a (no page could be read)" : `${(report.validityRate * 100).toFixed(1)}%`;
  return [
    `Citation check ${report.checkedOn}: ${report.quotes} quotes on ${report.urls} pages`,
    `  found: ${counts.found}`,
    `  not found on a page that was read: ${counts["not-found"]}`,
    `  unreachable: ${counts.unreachable}`,
    `  login required: ${counts["login-required"]}`,
    `  validity rate (found / read): ${rate}`,
    `Report: ${reportFile}`,
    "",
  ].join("\n");
}

export interface CitationCheckIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Sends the requests; defaults to the core's `fetch` transport. Tests pass a fake. */
  transport?: Transport;
  /** Replaces the folder the report is written to. */
  reportDirectory?: string;
  now?: () => Date;
}

const USAGE = `usage: citation-check <research.json> [--out <file>]
  Reads stored employer research results (the research file of the app or its backup section), opens every cited URL once with a plain request
  and reports how many quoted texts the page holds: found, not found, unreachable or login required (the last two say nothing about the quote).
  It follows no link, crawls nothing, keeps no page content and is never run in CI. The report (no quote, no page text) goes to
  .job-radar/citation-checks/<date>-citations.json, which git ignores, or to --out. Never commit it.
  Exit code: 0 success, 2 wrong usage or invalid input.
`;

async function run(args: readonly string[], io: CitationCheckIo): Promise<number> {
  const { values, positionals } = parseArgs({ args: [...args], options: { out: { type: "string" } }, allowPositionals: true });
  const [file, ...extra] = positionals;
  if (file === undefined || extra.length > 0) {
    io.stderr(USAGE);
    return 2;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new JobRadarError("INVALID_OPTION", `Cannot read the research file ${file}`);
  }
  const report = await checkCitations(text, io.transport ?? fetchTransport(), io.now);
  const reportFile = resolve(values.out ?? join(io.reportDirectory ?? DEFAULT_REPORT_DIRECTORY, `${report.checkedOn}-citations.json`));
  mkdirSync(dirname(reportFile), { recursive: true });
  writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  io.stdout(formatCitationReport(report, reportFile));
  return 0;
}

/** Runs the check and returns the exit code. */
export async function runCitationCheck(args: readonly string[], io: CitationCheckIo): Promise<number> {
  try {
    return await run(args, io);
  } catch (error) {
    if (error instanceof JobRadarError) {
      io.stderr(`${error.code}: ${error.message}\n`);
      return 2;
    }
    if (error instanceof SyntaxError) {
      io.stderr("INVALID_RESEARCH: the research file is not valid JSON\n");
      return 2;
    }
    if (error instanceof TypeError && "code" in error && typeof error.code === "string" && error.code.startsWith("ERR_PARSE_ARGS")) {
      io.stderr(`${error.message}\n${USAGE}`);
      return 2;
    }
    throw error;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(realpathSync(entry)).href) {
  process.exitCode = await runCitationCheck(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
