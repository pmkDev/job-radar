import type { ModelTransport } from "./eval-provider.js";
import {
  classifyMail,
  instrumentAiProvider,
  JobRadarError,
  MAIL_CLASSIFICATION_PROMPT_VERSION,
  MAIL_CLASSES,
  rankApplicationsForMail,
  type AiCallRecord,
  type AiProvider,
  type AiTelemetrySink,
  type MailClassification,
  type StructuredRequest,
} from "@job-radar/core";
import type { EvalMail, MailEvalDataset } from "./mail-dataset.js";
import { companyMatches, confusionTable, roleMatches, share, type ConfusionTable, type PredictedClass } from "./mail-metrics.js";
import { redactionLeaks } from "./mail-redaction-check.js";

/** The name of the fake mail classifier; a change to how it answers changes the name, so that records of different scriptings are not compared. */
export const FAKE_MAIL_CLASSIFIER_MODEL = "fake-mail-classifier-v1";

/** The confidence the fake classifier reports when a mail does not script another. */
const FAKE_CONFIDENCE = 0.9;

/** The one answer the fake classifier gives for a mail: what the dataset expects, except where the mail scripts another. */
export function fakeMailAnswer(mail: EvalMail): string {
  return JSON.stringify({
    class: mail.fake?.class ?? mail.expected.mailClass,
    company: mail.fake?.company === undefined ? mail.expected.company : mail.fake.company,
    role: mail.fake?.role === undefined ? mail.expected.role : mail.fake.role,
    confidence: mail.fake?.confidence ?? FAKE_CONFIDENCE,
  });
}

/**
 * A fake mail classifier for the runner, with no network and no cost: it gives the scripted answer for one mail and
 * fails with `UNEXPECTED_RESPONSE` when asked more often than scripted. Its token counts are a deterministic stand-in
 * (about four characters per token), so that the telemetry has tokens to add up. It reads nothing of the prompt: it
 * measures no model.
 */
export function fakeMailClassifierProvider(answers: readonly string[]): AiProvider {
  const queue = [...answers];
  return {
    id: "fake-mail-classifier",
    capabilities: { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: false },
    async generateStructured(request: StructuredRequest) {
      const text = queue.shift();
      if (text === undefined) throw new JobRadarError("UNEXPECTED_RESPONSE", "The fake mail classifier has no scripted answer left");
      return { text, usage: { inputTokens: Math.ceil(request.prompt.length / 4), outputTokens: Math.ceil(text.length / 4) } };
    },
  };
}

/** What one run of the task is made with. */
export interface MailClassifier {
  /** The provider's name for the report and record: `fake-mail-classifier` or a real one such as `anthropic`. */
  providerId: string;
  model: string;
  /** True for the fake classifier: its numbers guard the checks, they do not measure a model. */
  fake: boolean;
  /** How the model is reached: `api`, `claude-code` (not comparable 1:1 with an API run) or `fake`. */
  transport: ModelTransport;
  /** The provider for one mail (the fake one is scripted per mail; a real one is shared). */
  providerFor(mail: EvalMail): AiProvider;
}

/** The fake classifier: answers every mail as `fakeMailAnswer` says. */
export function fakeMailClassifier(): MailClassifier {
  return { providerId: "fake-mail-classifier", model: FAKE_MAIL_CLASSIFIER_MODEL, fake: true, transport: "fake", providerFor: (mail) => fakeMailClassifierProvider([fakeMailAnswer(mail)]) };
}

export interface MailEvalOptions {
  classifier: MailClassifier;
  /** Receives one record per classification request, like the app's telemetry sink. */
  telemetry?: AiTelemetrySink;
}

/** The accuracy of one value the model names (company or role). */
export interface NamedValueResult {
  correct: number;
  total: number;
  rate: number | undefined;
  /** Mails whose expected value is a name: the model must name it. */
  named: { correct: number; total: number };
  /** Mails whose expected value is null: the model must leave it out. */
  unnamed: { correct: number; total: number };
}

/** What the task measured. Counts and numbers only: no mail, company, role or address text. */
export interface MailEvalResult {
  providerId: string;
  model: string;
  fake: boolean;
  transport: ModelTransport;
  promptVersion: string;
  mails: number;
  languages: Record<string, number>;
  /** How the requests ended: the first answer followed the schema, only the repair did, or neither did and the mail failed. */
  outcomes: { valid: number; repaired: number; failed: number };
  /** Mails whose text was longer than the limit, so that the end was not sent. */
  textCut: number;
  classAccuracy: { correct: number; total: number; rate: number | undefined; confusion: ConfusionTable };
  company: NamedValueResult;
  role: NamedValueResult;
  /** Whether the first proposal of the matching is the expected application (or nothing is proposed where there is none). */
  match: { correct: number; total: number; rate: number | undefined; withApplication: { correct: number; total: number }; withoutApplication: { correct: number; total: number } };
  /** What redaction left of the invented addresses and numbers in what would be sent. */
  redaction: { mails: number; mailsWithLeaks: number; leaks: number; leakedMails: string[] };
}

function namedValue(results: readonly { expected: string | null; correct: boolean }[]): NamedValueResult {
  const count = (named: boolean) => {
    const group = results.filter((result) => (result.expected !== null) === named);
    return { correct: group.filter((result) => result.correct).length, total: group.length };
  };
  const correct = results.filter((result) => result.correct).length;
  return { correct, total: results.length, rate: share(correct, results.length), named: count(true), unnamed: count(false) };
}

/**
 * Classifies every mail of the dataset with the classifier (through `classifyMail`, so that the prompt, the redaction
 * and the schema check are the app's own), matches it to the dataset's applications from what the model named, and
 * measures: class accuracy with the confusion table, company and role accuracy, the share of correct first
 * proposals, and whether anything that should have been redacted reached the provider. A mail whose answers never follow
 * the schema counts as `failed`: wrong in every metric. Any other failure (an exhausted script, a network error) is thrown.
 */
export async function evaluateMails({ mails, applications }: MailEvalDataset, options: MailEvalOptions): Promise<MailEvalResult> {
  const { classifier } = options;
  const pairs: { expected: (typeof MAIL_CLASSES)[number]; predicted: PredictedClass }[] = [];
  const companies: { expected: string | null; correct: boolean }[] = [];
  const roles: { expected: string | null; correct: boolean }[] = [];
  const matches: { hasApplication: boolean; correct: boolean }[] = [];
  const leakedMails: string[] = [];
  let leaks = 0;
  const outcomes = { valid: 0, repaired: 0, failed: 0 };
  let textCut = 0;
  for (const mail of mails) {
    const sent: string[] = [];
    const base = classifier.providerFor(mail);
    const recording: AiProvider = { ...base, async generateStructured(request) {
      sent.push(request.prompt);
      if (!base.generateStructured) throw new JobRadarError("UNSUPPORTED_CAPABILITY", "The provider has no structured output");
      return base.generateStructured(request);
    } };
    let call: AiCallRecord | undefined;
    const sink: AiTelemetrySink = {
      record(record) {
        call = record;
        options.telemetry?.record(record);
      },
    };
    const provider = instrumentAiProvider(recording, sink, { task: "mail-classification", promptVersion: MAIL_CLASSIFICATION_PROMPT_VERSION });
    let classification: MailClassification | undefined;
    try {
      classification = await classifyMail(provider, { model: classifier.model, mail: mail.text });
    } catch (error) {
      if (!(error instanceof JobRadarError && error.code === "INVALID_MODEL_OUTPUT")) throw error;
    }
    const found = redactionLeaks(sent.join("\n"), mail.sensitive);
    if (found.length > 0) {
      leaks += found.length;
      leakedMails.push(mail.id);
    }
    if (call === undefined) throw new JobRadarError("UNEXPECTED_RESPONSE", "The mail classification request left no telemetry record");
    if (classification === undefined) outcomes.failed += 1;
    else if (call.schemaFailures > 0) outcomes.repaired += 1;
    else outcomes.valid += 1;
    if (classification?.textCut) textCut += 1;

    pairs.push({ expected: mail.expected.mailClass, predicted: classification?.mailClass ?? "failed" });
    companies.push({ expected: mail.expected.company, correct: classification !== undefined && companyMatches(mail.expected.company, classification.company) });
    roles.push({ expected: mail.expected.role, correct: classification !== undefined && roleMatches(mail.expected.role, classification.role) });
    const proposals = classification === undefined ? [] : rankApplicationsForMail(applications, { company: classification.company, role: classification.role });
    const top = proposals[0]?.application.id ?? null;
    matches.push({ hasApplication: mail.expected.applicationId !== null, correct: classification !== undefined && top === mail.expected.applicationId });
  }
  const correctClasses = pairs.filter(({ expected, predicted }) => expected === predicted).length;
  const matchGroup = (hasApplication: boolean) => {
    const group = matches.filter((match) => match.hasApplication === hasApplication);
    return { correct: group.filter((match) => match.correct).length, total: group.length };
  };
  const matchCorrect = matches.filter((match) => match.correct).length;
  const languages: Record<string, number> = {};
  for (const mail of mails) languages[mail.language] = (languages[mail.language] ?? 0) + 1;
  return {
    providerId: classifier.providerId,
    model: classifier.model,
    fake: classifier.fake,
    transport: classifier.transport,
    promptVersion: MAIL_CLASSIFICATION_PROMPT_VERSION,
    mails: mails.length,
    languages,
    outcomes,
    textCut,
    classAccuracy: { correct: correctClasses, total: pairs.length, rate: share(correctClasses, pairs.length), confusion: confusionTable(pairs) },
    company: namedValue(companies),
    role: namedValue(roles),
    match: { correct: matchCorrect, total: matches.length, rate: share(matchCorrect, matches.length), withApplication: matchGroup(true), withoutApplication: matchGroup(false) },
    redaction: { mails: mails.length, mailsWithLeaks: leakedMails.length, leaks, leakedMails },
  };
}
