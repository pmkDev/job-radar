import { planBulkOperation, type BulkOperationPlan } from "./ai-cost-guard.js";
import { generateStructuredObserved, type AiProvider, type AiUsage } from "./ai-provider.js";
import type { AiTaskSetting } from "./ai-tasks.js";
import { JobRadarError } from "./errors.js";
import { redactMail } from "./mail-redaction.js";
import { buildMailClassificationPrompt, mailClassificationSchema, mailTextCut, MAIL_CLASSIFICATION_PROMPT_VERSION, type MailClass } from "./prompts/mail-classification.js";

/** What the model made of a mail. Nothing of it is saved by the core. */
export interface MailClassification {
  mailClass: MailClass;
  /** The employer the mail names; undefined when it names none. */
  company?: string;
  /** The job title the mail names; undefined when it names none. */
  role?: string;
  /** 0 to 1: how sure the model says it is of the class. */
  confidence: number;
  promptVersion: string;
  model: string;
  /** True when the first answer was invalid and the repair attempt produced this one. */
  repaired: boolean;
  /** Whether the mail was longer than `MAX_MAIL_CHARS` and its end was not sent. */
  textCut: boolean;
  /** The tokens of every answer that reached the provider, when it reports them. */
  usage?: AiUsage;
}

export interface ClassifyMailOptions {
  model: string;
  /** The mail as the user checked it (normally the text `redactMail` returned, perhaps edited). It is redacted again before anything is sent. */
  mail: string;
}

interface RawClassification {
  class: MailClass;
  company: string | null;
  role: string | null;
  confidence: number;
}

/** The text of an optional answer field, or undefined when it is null or blank. */
function namedOrUndefined(value: string | null): string | undefined {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? undefined : trimmed;
}

/** The text that goes to the provider: the mail redacted once more, so that only redacted text ever leaves, whatever the caller passed. */
function sentText(mail: string): string {
  return redactMail(mail).text;
}

function requireText(mail: string): string {
  const text = sentText(mail);
  if (text.trim() === "") throw new JobRadarError("INVALID_OPTION", "The mail is empty");
  return text;
}

/** Characters of an answer: four short fields. An upper bound, not a forecast. */
const ANSWER_CHARS = 300;

/**
 * Plans the one call of `classifyMail` for the cost guard: the prompt and the schema for this mail (cut at the limit),
 * priced with the model of the task's setting. The caller asks the user when the plan needs confirmation and does not
 * call `classifyMail` when the task is switched off. Fails with `INVALID_OPTION` for an empty mail.
 */
export function planMailClassification(setting: AiTaskSetting, options: { mail: string }): BulkOperationPlan {
  const prompt = buildMailClassificationPrompt(requireText(options.mail));
  return planBulkOperation(setting, { task: "mail-classification", calls: 1, inputCharsPerCall: prompt.length + JSON.stringify(mailClassificationSchema()).length, outputCharsPerCall: ANSWER_CHARS });
}

/**
 * Asks the provider what a mail about an application is: its class (acknowledgement, invitation, rejection, question or
 * other), the company and role it names and a confidence. Only redacted text goes to the provider: the mail is run
 * through `redactMail` here, whatever the caller passes (redacting already redacted text changes nothing), and the text is
 * cut at `MAX_MAIL_CHARS`. The answer is validated against the schema; an invalid answer gets one repair attempt, and a
 * second one fails with `INVALID_MODEL_OUTPUT`. A company or role the mail does not name comes back as undefined.
 *
 * Nothing is saved or matched here. Fails with `UNSUPPORTED_CAPABILITY` when the provider cannot do structured output
 * and with `INVALID_OPTION` for an empty mail. Nothing of the mail appears in an error.
 */
export async function classifyMail(provider: AiProvider, { model, mail }: ClassifyMailOptions): Promise<MailClassification> {
  const text = requireText(mail);
  const prompt = buildMailClassificationPrompt(text);
  let usage: AiUsage | undefined;
  const { value, repaired } = await generateStructuredObserved(provider, { model, prompt, schema: mailClassificationSchema() }, ({ answer }) => {
    if (answer.usage) usage = { inputTokens: (usage?.inputTokens ?? 0) + answer.usage.inputTokens, outputTokens: (usage?.outputTokens ?? 0) + answer.usage.outputTokens };
  });
  const raw = value as RawClassification;
  const company = namedOrUndefined(raw.company);
  const role = namedOrUndefined(raw.role);
  return {
    mailClass: raw.class,
    ...(company === undefined ? {} : { company }),
    ...(role === undefined ? {} : { role }),
    confidence: raw.confidence,
    promptVersion: MAIL_CLASSIFICATION_PROMPT_VERSION,
    model,
    repaired,
    textCut: mailTextCut(text),
    ...(usage ? { usage } : {}),
  };
}
