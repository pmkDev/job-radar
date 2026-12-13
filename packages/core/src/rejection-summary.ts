import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import { generateStructuredObserved, type AiProvider, type AiUsage } from "./ai-provider.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import type { Application } from "./applications.js";
import { applicationsNewestFirst } from "./application-timeline.js";
import { JobRadarError } from "./errors.js";
import { languageName, LANGUAGE_CODE } from "./language.js";
import { patternSuggestionFrom, type PatternSuggestion } from "./pattern-suggestion.js";
import { redactMail } from "./mail-redaction.js";
import { buildRejectionSummaryPrompt, rejectionSummarySchema, MAX_REJECTION_THEMES, REJECTION_SUMMARY_PROMPT_VERSION, type RejectionPromptEntry } from "./prompts/rejection-summary.js";

/** Fewer rejections than this give no summary: with so few, "recurring" would mean a coincidence. */
export const MIN_REJECTIONS_FOR_SUMMARY = 3;

/** The most rejected applications one call covers (the newest); older ones are left out and the scope says how many. */
export const MAX_SUMMARY_APPLICATIONS = 30;

/** A reason must rest on at least this many applications to count as recurring. */
export const MIN_THEME_APPLICATIONS = 2;

/** Characters of an answer: up to six themes with a title, two sentences and some aliases each. An upper bound, not a forecast. */
const ANSWER_CHARS = 3500;

/** What a call covers, said before it is made. */
export interface RejectionSummaryScope {
  /** All applications with a rejection. */
  rejections: number;
  /** How many of them the call covers: the newest `MAX_SUMMARY_APPLICATIONS`. */
  used: number;
  /** How many older ones are left out. */
  cut: number;
  /** How many saved excerpts go with them. */
  excerpts: number;
  /** Whether `rejections` reaches `MIN_REJECTIONS_FOR_SUMMARY`. */
  enough: boolean;
}

function isRejected(application: Application): boolean {
  return application.events.some(({ kind }) => kind === "rejection");
}

/** The rejected applications a call covers, newest first (by application day, then id). */
function coveredApplications(applications: readonly Application[]): { all: number; covered: Application[] } {
  const rejected = applicationsNewestFirst(applications.filter(isRejected));
  return { all: rejected.length, covered: rejected.slice(0, MAX_SUMMARY_APPLICATIONS) };
}

/** The excerpts of an application, run through the mail redaction once more: stored ones were redacted when saved, and only redacted text is ever sent. */
function excerptsOf(application: Application): RejectionPromptEntry["excerpts"] {
  return application.events.flatMap(({ kind, excerpt }) => {
    const text = excerpt === undefined ? "" : redactMail(excerpt).text;
    return text === "" ? [] : [{ kind, text }];
  });
}

/** What a summary of these applications would cover. Pure counting; sends nothing. */
export function rejectionSummaryScope(applications: readonly Application[]): RejectionSummaryScope {
  const { all, covered } = coveredApplications(applications);
  return { rejections: all, used: covered.length, cut: all - covered.length, excerpts: covered.reduce((sum, application) => sum + excerptsOf(application).length, 0), enough: all >= MIN_REJECTIONS_FOR_SUMMARY };
}

interface Prepared {
  /** How many rejected applications there are, and how many of them the call covers. */
  all: number;
  used: number;
  entries: RejectionPromptEntry[];
  /** The application behind each alias. */
  byAlias: Map<string, Application>;
}

function prepare(applications: readonly Application[]): Prepared {
  const { all, covered } = coveredApplications(applications);
  if (all < MIN_REJECTIONS_FOR_SUMMARY) throw new JobRadarError("INVALID_OPTION", `A summary needs at least ${MIN_REJECTIONS_FOR_SUMMARY} rejected applications; there are ${all}`);
  const byAlias = new Map<string, Application>();
  const entries = covered.map((application, index): RejectionPromptEntry => {
    const alias = `A${index + 1}`;
    byAlias.set(alias, application);
    return { alias, title: application.snapshot.title, text: application.textMissing ? "" : application.snapshot.text, excerpts: excerptsOf(application) };
  });
  return { all, used: covered.length, entries, byAlias };
}

function checkedLanguage(uiLanguage: string): { uiLanguage: string; uiLanguageName?: string } {
  if (!LANGUAGE_CODE.test(uiLanguage)) throw new JobRadarError("INVALID_OPTION", "The UI language must be a language code such as en or de");
  const name = languageName(uiLanguage);
  return { uiLanguage, ...(name ? { uiLanguageName: name } : {}) };
}

/**
 * Plans the one call of `summarizeRejections` for the cost guard: the prompt and the schema for these applications,
 * priced with the model of the task's setting. The caller shows the estimate and asks the user before anything is sent,
 * and does not call `summarizeRejections` when the plan says the task is switched off. Fails with `INVALID_OPTION` for fewer
 * than `MIN_REJECTIONS_FOR_SUMMARY` rejected applications.
 */
export function planRejectionSummary(setting: AiTaskSetting, options: { applications: readonly Application[]; uiLanguage?: string }): BulkOperationPlan {
  const { entries } = prepare(options.applications);
  const prompt = buildRejectionSummaryPrompt({ entries, ...checkedLanguage(options.uiLanguage ?? "en") });
  return planBulkOperation(setting, { task: "rejection-summary", calls: 1, inputCharsPerCall: prompt.length + JSON.stringify(rejectionSummarySchema()).length, outputCharsPerCall: ANSWER_CHARS });
}

export interface SummarizeRejectionsOptions {
  /** The pinned model id of the task. */
  model: string;
  /** The applications of the log; the ones with a rejection are used. Their posting texts and saved excerpts (never the notes or the company names) go to the provider. */
  applications: readonly Application[];
  /** The UI language as a code such as `en` or `de`: the language the model writes in. */
  uiLanguage: string;
}

/** One recurring reason with the applications it rests on. */
export interface RejectionTheme {
  title: string;
  summary: string;
  /** The ids of the applications behind the reason, at least `MIN_THEME_APPLICATIONS`, in the order of the log (newest first). */
  applicationIds: string[];
  /** A demotion pattern the model proposes for the reason, with the theme as its evidence. It is inactive: it is in no pattern list until the user accepts it. */
  suggestion?: PatternSuggestion;
}

export interface RejectionSummary {
  /** The reasons that rest on at least two known applications; empty when none recurs. */
  themes: RejectionTheme[];
  /** How many applications the call covered. */
  used: number;
  /** How many rejected applications were left out because they were older than the newest `MAX_SUMMARY_APPLICATIONS`. */
  cut: number;
  /** How many themes of the answer were dropped: they named fewer than two known applications. */
  dropped: number;
  promptVersion: string;
  model: string;
  /** True when the first answer was invalid and the repair attempt produced this one. */
  repaired: boolean;
  /** The tokens of every answer that reached the provider, when it reports them. */
  usage?: AiUsage;
}

interface RawTheme {
  title: string;
  summary: string;
  applications: string[];
  suggestedLabel?: string;
  suggestedPatterns?: string[];
}

/**
 * Asks the provider which reasons recur across the rejected applications. The posting texts (each cut at
 * `MAX_POSTING_CHARS`), the titles and the excerpts the user saved go to the provider under aliases, nothing else: no
 * notes, company names, links or application days. The answer must follow the schema; an invalid answer gets one repair
 * attempt, then the call fails with `INVALID_MODEL_OUTPUT`. A theme is then checked against the applications that were
 * sent: aliases the call did not send are taken out, and a theme left with fewer than `MIN_THEME_APPLICATIONS`
 * applications is dropped, so that every theme shown rests on applications of the log.
 *
 * Nothing is saved, and no pattern is created or activated: a theme is a text for the user to read, and its suggested pattern is only a proposal (`acceptSuggestion` is what adds one to a list). Fails with
 * `INVALID_OPTION` for fewer than `MIN_REJECTIONS_FOR_SUMMARY` rejected applications or a malformed language code, and with
 * `UNSUPPORTED_CAPABILITY` when the provider cannot do structured output. No posting text appears in an error.
 */
export async function summarizeRejections(provider: AiProvider, { model, applications, uiLanguage }: SummarizeRejectionsOptions): Promise<RejectionSummary> {
  const { all, used, entries, byAlias } = prepare(applications);
  const prompt = buildRejectionSummaryPrompt({ entries, ...checkedLanguage(uiLanguage) });
  let usage: AiUsage | undefined;
  const { value, repaired } = await generateStructuredObserved(provider, { model, prompt, schema: rejectionSummarySchema() }, ({ answer }) => {
    if (answer.usage) usage = { inputTokens: (usage?.inputTokens ?? 0) + answer.usage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + answer.usage.outputTokens };
  });
  const order = [...byAlias.keys()];
  const themes: RejectionTheme[] = [];
  let dropped = 0;
  for (const raw of (value as { themes: RawTheme[] }).themes.slice(0, MAX_REJECTION_THEMES)) {
    const aliases = order.filter((alias) => raw.applications.some((named) => named.trim().replace(/^\[|\]$/g, "").toUpperCase() === alias));
    const applicationIds = aliases.flatMap((alias) => byAlias.get(alias)?.id ?? []);
    if (applicationIds.length < MIN_THEME_APPLICATIONS) {
      dropped += 1;
      continue;
    }
    const suggestion = patternSuggestionFrom(raw.suggestedLabel?.trim() || raw.title, raw.suggestedPatterns ?? []);
    themes.push({ title: raw.title.trim(), summary: raw.summary.trim(), applicationIds, ...(suggestion ? { suggestion } : {}) });
  }
  return { themes, used, cut: all - used, dropped, promptVersion: REJECTION_SUMMARY_PROMPT_VERSION, model, repaired, ...(usage ? { usage } : {}) };
}
