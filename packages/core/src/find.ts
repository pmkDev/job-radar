import { JobRadarError } from "./errors.js";
import type { SourcePlugin } from "./plugin.js";
import { slugSpellings } from "./slug-candidates.js";
import { callPlugin, limitConcurrency, loadBody, requestsOf } from "./runner.js";
import type { Transport } from "./transport.js";

/** A board that has open jobs. */
export interface FoundBoard {
  /** The id of the board system's plugin. */
  system: string;
  /** The system's display name. */
  label: string;
  slug: string;
  /** The company's name as the board states it; the slug when the board does not. */
  name: string;
  /** Open jobs; at least 1. */
  jobs: number;
}

/** A probe that failed for a reason other than "no such board". */
export interface ProbeFailure {
  system: string;
  slug: string;
  code: JobRadarError["code"];
  message: string;
}

export interface FindResult {
  /** Boards with open jobs, most jobs first. */
  boards: FoundBoard[];
  /** Probes that could not be answered (network, unreadable response); a board missing here may still exist. */
  failures: ProbeFailure[];
}

export interface FindOptions {
  plugins: readonly SourcePlugin[];
  transport: Transport;
}

/** A host name with at least one dot, optionally followed by a port and a path: an address typed without its scheme. */
const SCHEMELESS_ADDRESS = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i;

/** The web address a query is, with or without `https://`; undefined for a name or a slug. */
function urlOf(query: string): { url: URL; typedScheme: boolean } | undefined {
  const url = URL.parse(query);
  if (url) return /^https?:$/.test(url.protocol) ? { url, typedScheme: true } : undefined;
  const schemeless = SCHEMELESS_ADDRESS.test(query) ? URL.parse(`https://${query}`) : null;
  return schemeless ? { url: schemeless, typedScheme: false } : undefined;
}

/** The company name that most of a board's jobs state; the first one named wins a tie. */
function boardName(companies: readonly string[], fallback: string): string {
  const counts = new Map<string, number>();
  for (const company of companies) if (company) counts.set(company, (counts.get(company) ?? 0) + 1);
  let best = fallback;
  let bestCount = 0;
  for (const [company, count] of counts) {
    if (count > bestCount) {
      best = company;
      bestCount = count;
    }
  }
  return best;
}

/** The board a URL points to, as a system and a slug; undefined when no plugin recognizes it. */
function boardOfUrl(url: URL, plugins: readonly SourcePlugin[]): { plugin: SourcePlugin; slug: string } | undefined {
  for (const plugin of plugins) {
    const company = callPlugin(plugin, () => plugin.board?.fromUrl(url) ?? plugin.postingFromUrl?.(url)?.company);
    if (company) return { plugin, slug: company.slug };
  }
  return undefined;
}

/** Every system with every slug to try on it: the lower-case spellings, and the typed one where case matters. */
function nameProbes(query: string, plugins: readonly SourcePlugin[]): { plugin: SourcePlugin; slug: string }[] {
  const { lower, typed } = slugSpellings(query);
  return plugins.flatMap((plugin) => {
    const slugs = plugin.board?.caseInsensitive || typed === undefined ? lower : [...lower, typed];
    return slugs.map((slug) => ({ plugin, slug }));
  });
}

/** The jobs on one board, or undefined when the system has no such board. */
async function probe(plugin: SourcePlugin, slug: string, transport: Transport): Promise<FoundBoard | undefined> {
  const config = { companies: [{ slug }] };
  if (callPlugin(plugin, () => plugin.skip?.(config))) return undefined;
  const [request] = callPlugin(plugin, () => requestsOf(plugin, config));
  if (!request) return undefined;
  const missing = () => new JobRadarError("BOARD_NOT_FOUND", `No ${plugin.label} job board for "${slug}"`);
  let body: unknown;
  try {
    body = await loadBody(plugin, request, transport, missing);
  } catch (error) {
    if (error instanceof JobRadarError && error.code === "BOARD_NOT_FOUND") return undefined;
    throw error;
  }
  const { jobs, dropped = 0 } = callPlugin(plugin, () => plugin.parse(body, request.context ?? {}));
  if (jobs.length === 0 && dropped > 0) {
    throw new JobRadarError("UNEXPECTED_RESPONSE", `${plugin.label} lists ${dropped} jobs for "${slug}" that could not be read`);
  }
  const count = callPlugin(plugin, () => plugin.board?.countJobs?.(body) ?? jobs.length);
  if (count < 1) return undefined;
  return { system: plugin.id, label: plugin.label, slug, name: boardName(jobs.map((job) => job.company), slug), jobs: count };
}

/**
 * Finds which board systems list jobs for a company. A board URL names its system and slug; any
 * other query is tried as a slug on every board system.
 */
export async function findCompany(query: string, options: FindOptions): Promise<FindResult> {
  const boards = options.plugins.filter((plugin) => plugin.kind === "board" && plugin.board);
  const address = urlOf(query.trim());
  const target = address && boardOfUrl(address.url, boards);
  let probes: { plugin: SourcePlugin; slug: string }[];
  if (target) {
    probes = [target];
  } else if (address && (address.typedScheme || /[/:]/.test(query.trim()))) {
    throw new JobRadarError("UNSUPPORTED_URL", `No board system recognizes this URL: ${query.trim()}`);
  } else {
    // A name with a dot ("acme.io") that is no board address is tried as a slug.
    probes = nameProbes(query, boards);
    if (probes.length === 0 && boards.length > 0) {
      throw new JobRadarError("INVALID_OPTION", "Name a company, a slug or a board URL to look for");
    }
  }
  const transport = limitConcurrency(options.transport, 4);
  const found: FoundBoard[] = [];
  const failures: ProbeFailure[] = [];
  await Promise.all(
    probes.map(async ({ plugin, slug }) => {
      try {
        const board = await probe(plugin, slug, transport);
        if (board) found.push(board);
      } catch (error) {
        const { code, message } = error instanceof JobRadarError ? error : new JobRadarError("PLUGIN_ERROR", String(error));
        failures.push({ system: plugin.id, slug, code, message });
      }
    }),
  );
  failures.sort((a, b) => a.system.localeCompare(b.system) || a.slug.localeCompare(b.slug));
  found.sort((a, b) => b.jobs - a.jobs || a.system.localeCompare(b.system) || a.slug.localeCompare(b.slug));
  return { boards: found, failures };
}
