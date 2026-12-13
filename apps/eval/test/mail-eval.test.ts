import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JobRadarError, MAIL_CLASSES, MAIL_CLASSIFICATION_PROMPT_VERSION, type AiCallRecord, type Transport, type TransportRequest } from "@job-radar/core";
import { runEval } from "../src/eval.js";
import { loadMailDataset, MAIL_EDGE_CASES, MAIL_LANGUAGES, parseMailDatasetText, type MailEvalDataset } from "../src/mail-dataset.js";
import { evaluateMails, fakeMailAnswer, fakeMailClassifier, fakeMailClassifierProvider, FAKE_MAIL_CLASSIFIER_MODEL, type MailClassifier } from "../src/mail-eval.js";
import type { MailRunRecord } from "../src/mail-record.js";
import { GOLDEN_MAIL_DATASET, GOLDEN_MAIL_THRESHOLDS } from "../src/mail-task.js";
import { mailThresholdFailures, parseMailThresholdsText } from "../src/mail-thresholds.js";
import { runResultsTable } from "../src/results-table.js";

const golden = loadMailDataset(GOLDEN_MAIL_DATASET);
const thresholds = parseMailThresholdsText(readFileSync(GOLDEN_MAIL_THRESHOLDS, "utf8"));
const temporary = (): string => mkdtempSync(join(tmpdir(), "job-radar-mail-eval-"));

/** The golden dataset with the mails changed by `change`. */
const withMails = (change: (mails: MailEvalDataset["mails"]) => MailEvalDataset["mails"]): MailEvalDataset => ({ ...golden, mails: change(structuredClone(golden.mails)) });

/** A classifier that answers every mail with the same scripted answers (one list per mail). */
const scripted = (answersFor: (mailId: string) => string[]): MailClassifier => ({
  providerId: "fake-mail-classifier",
  model: FAKE_MAIL_CLASSIFIER_MODEL,
  fake: true,
  transport: "fake",
  providerFor: (mail) => fakeMailClassifierProvider(answersFor(mail.id)),
});

describe("the invented golden mails", () => {
  it("has every class and every edge case in German and in English", () => {
    for (const language of MAIL_LANGUAGES) {
      const mails = golden.mails.filter((mail) => mail.language === language);
      for (const mailClass of MAIL_CLASSES) expect(mails.some((mail) => mail.expected.mailClass === mailClass), `${language} ${mailClass}`).toBe(true);
      for (const edgeCase of MAIL_EDGE_CASES) expect(mails.some((mail) => mail.edgeCases.includes(edgeCase)), `${language} ${edgeCase}`).toBe(true);
    }
  });

  it("covers the edge cases with the class they must get: a rejection that says maybe later is a rejection, an out-of-office reply is other", () => {
    const of = (edgeCase: (typeof MAIL_EDGE_CASES)[number]) => golden.mails.filter((mail) => mail.edgeCases.includes(edgeCase));
    expect(of("maybe-later").every((mail) => mail.expected.mailClass === "rejection")).toBe(true);
    expect(of("no-company").every((mail) => mail.expected.company === null)).toBe(true);
    expect(of("auto-reply").map((mail) => mail.expected.mailClass).sort()).toEqual(["acknowledgement", "acknowledgement", "other", "other"]);
  });

  it("is invented: placeholder ids, addresses at reserved example domains and applications with placeholder ids", () => {
    expect(golden.mails.map((mail) => mail.id)).toEqual(expect.arrayContaining(["mail-en-01", "mail-de-12"]));
    expect(golden.mails.every((mail) => /^mail-(?:de|en)-\d{2}$/.test(mail.id))).toBe(true);
    expect(golden.applications.every((application) => /^app-\d{2}$/.test(application.id))).toBe(true);
    const addresses = golden.mails.flatMap((mail) => [...mail.text.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)].map((match) => match[1] ?? ""));
    expect(addresses.length).toBeGreaterThan(20);
    expect(addresses.every((domain) => /(?:^|\.)example\.(?:com|org|net)$/.test(domain))).toBe(true);
  });

  it("lists, for every mail, strings that really are in its text, so that the leak check cannot go stale", () => {
    for (const mail of golden.mails) {
      for (const secret of mail.sensitive) expect(mail.text, `${mail.id}: ${secret}`).toContain(secret);
    }
  });

  it("matches the mails that name an application to one of its applications, and the others to none", () => {
    const ids = new Set(golden.applications.map((application) => application.id));
    for (const mail of golden.mails) {
      if (mail.expected.applicationId !== null) expect(ids.has(mail.expected.applicationId)).toBe(true);
      else expect(mail.expected.company === null && mail.expected.role === null).toBe(true);
    }
  });
});

describe("redaction in CI: no address or number reaches the provider", () => {
  it("leaves no listed string, address or phone number in the prompt of any golden mail", async () => {
    const result = await evaluateMails(golden, { classifier: fakeMailClassifier() });
    expect(result.redaction).toEqual({ mails: 24, mailsWithLeaks: 0, leaks: 0, leakedMails: [] });
    expect(mailThresholdFailures(result, thresholds)).toEqual([]);
  });

  it("reports a mail whose listed string survives redaction, by id and without its text", async () => {
    const leaky = withMails((mails) => {
      const mail = mails.find((candidate) => candidate.id === "mail-en-01");
      if (mail === undefined) throw new Error("fixture");
      mail.sensitive.push("Hello Jordan Sample");
      return mails;
    });
    const result = await evaluateMails(leaky, { classifier: fakeMailClassifier() });
    expect(result.redaction).toEqual({ mails: 24, mailsWithLeaks: 1, leaks: 1, leakedMails: ["mail-en-01"] });
    expect(mailThresholdFailures(result, thresholds)).toEqual([expect.stringMatching(/^1 mails keep an address, a number or a listed string after redaction \(mail-en-01\)/)]);
  });
});

describe("the mail task on the invented mail dataset with the fake classifier", () => {
  it("measures class, company, role and match accuracy and keeps the committed thresholds", async () => {
    const result = await evaluateMails(golden, { classifier: fakeMailClassifier() });
    expect(result).toMatchObject({ providerId: "fake-mail-classifier", model: FAKE_MAIL_CLASSIFIER_MODEL, fake: true, promptVersion: MAIL_CLASSIFICATION_PROMPT_VERSION, mails: 24, languages: { en: 12, de: 12 }, outcomes: { valid: 24, repaired: 0, failed: 0 } });
    expect(result.classAccuracy).toMatchObject({ correct: 22, total: 24 });
    expect(result.company).toMatchObject({ correct: 23, total: 24, named: { correct: 15, total: 16 }, unnamed: { correct: 8, total: 8 } });
    expect(result.role).toMatchObject({ correct: 22, total: 24, named: { correct: 18, total: 20 }, unnamed: { correct: 4, total: 4 } });
    expect(result.match).toMatchObject({ correct: 23, total: 24, withApplication: { correct: 19, total: 20 }, withoutApplication: { correct: 4, total: 4 } });
    expect(mailThresholdFailures(result, thresholds)).toEqual([]);
  });

  it("shows the scripted errors in the confusion table: a rejection that says maybe later answered as other, an out-of-office reply as an acknowledgement", async () => {
    const { confusion } = (await evaluateMails(golden, { classifier: fakeMailClassifier() })).classAccuracy;
    expect(confusion.rejection).toEqual({ acknowledgement: 0, invitation: 0, rejection: 5, question: 0, other: 1, failed: 0 });
    expect(confusion.other).toEqual({ acknowledgement: 1, invitation: 0, rejection: 0, question: 0, other: 5, failed: 0 });
    expect(confusion.invitation.invitation + confusion.question.question + confusion.acknowledgement.acknowledgement).toBe(12);
  });

  it("matches a mail with the company and role the model named, not the expected ones: a wrong role at no company picks the newer of two equal scores", async () => {
    const result = await evaluateMails(golden, { classifier: fakeMailClassifier() });
    // mail-en-04 names no company; the fake says "Data Engineer", which fits two applications equally, and the newer one wins.
    expect(result.match.withApplication).toEqual({ correct: 19, total: 20 });
    // Without the scripted errors every class, company, role and match is right.
    const right = await evaluateMails(withMails((mails) => mails.map(({ fake: _fake, ...mail }) => mail)), { classifier: fakeMailClassifier() });
    expect(right.match).toMatchObject({ correct: 24, total: 24 });
    expect(right.classAccuracy.correct).toBe(24);
  });

  it("counts a mail whose answers never follow the schema as failed, wrong in every metric, and one repaired when only the repair does", async () => {
    const answerFor = (id: string) => fakeMailAnswer(golden.mails.find((mail) => mail.id === id) as MailEvalDataset["mails"][number]);
    const result = await evaluateMails(withMails((mails) => mails.slice(0, 3)), {
      classifier: scripted((id) => (id === "mail-en-01" ? ["not json", "still not json"] : id === "mail-en-02" ? ["{}", answerFor(id)] : [answerFor(id)])),
    });
    expect(result.outcomes).toEqual({ valid: 1, repaired: 1, failed: 1 });
    expect(result.classAccuracy).toMatchObject({ correct: 2, total: 3 });
    expect(result.classAccuracy.confusion.acknowledgement.failed).toBe(1);
    expect(result.company.correct).toBe(2);
    expect(result.match.correct).toBe(2);
  });

  it("fails with UNEXPECTED_RESPONSE, not as an invalid answer, when the script runs out", async () => {
    await expect(evaluateMails(withMails((mails) => mails.slice(0, 1)), { classifier: scripted(() => []) })).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });

  it("reports one telemetry record per mail, with the task and prompt version", async () => {
    const calls: AiCallRecord[] = [];
    await evaluateMails(golden, { classifier: fakeMailClassifier(), telemetry: { record: (call) => calls.push(call) } });
    expect(calls).toHaveLength(24);
    expect(calls.every((call) => call.task === "mail-classification" && call.promptVersion === MAIL_CLASSIFICATION_PROMPT_VERSION && call.model === FAKE_MAIL_CLASSIFIER_MODEL)).toBe(true);
  });

  it("says that a metric is undefined instead of passing it, and fails a threshold it misses", async () => {
    const none = await evaluateMails({ ...golden, mails: [] }, { classifier: fakeMailClassifier() });
    expect(mailThresholdFailures(none, thresholds)).toHaveLength(4);
    const strict = { ...thresholds, classAccuracyMin: 0.95, matchAccuracyMin: 1 };
    const failures = mailThresholdFailures(await evaluateMails(golden, { classifier: fakeMailClassifier() }), strict);
    expect(failures).toEqual([expect.stringContaining("class accuracy 0.9167 is below the threshold 0.95"), expect.stringContaining("match accuracy 0.9583 is below the threshold 1")]);
  });
});

describe("the mail dataset files", () => {
  const text = JSON.stringify({ schemaVersion: 1, applications: golden.applications.map(({ id, snapshot, appliedOn }) => ({ id, company: snapshot.company, title: snapshot.title, appliedOn })), mails: golden.mails });

  it("names the field at fault for a file it cannot use", () => {
    expect(parseMailDatasetText(text).mails).toHaveLength(24);
    const change = (patch: (value: { applications: Record<string, unknown>[]; mails: Record<string, unknown>[] }) => void): string => {
      const value = JSON.parse(text) as { applications: Record<string, unknown>[]; mails: Record<string, unknown>[] };
      patch(value);
      return JSON.stringify({ schemaVersion: 1, ...value });
    };
    expect(() => parseMailDatasetText("not json")).toThrow(/not valid JSON/);
    expect(() => parseMailDatasetText(JSON.stringify({ schemaVersion: 2 }))).toThrow(/schemaVersion/);
    expect(() => parseMailDatasetText(change((value) => ((value.mails[0] as Record<string, unknown>)["language"] = "fr")))).toThrow(/mails\[0\]\.language/);
    expect(() => parseMailDatasetText(change((value) => ((value.mails[1] as Record<string, unknown>)["id"] = "mail-en-01")))).toThrow(/used twice/);
    expect(() => parseMailDatasetText(change((value) => ((value.mails[0] as { expected: Record<string, unknown> }).expected["mailClass"] = "offer")))).toThrow(/expected\.mailClass/);
    expect(() => parseMailDatasetText(change((value) => ((value.mails[0] as { expected: Record<string, unknown> }).expected["applicationId"] = "app-99")))).toThrow(/no application "app-99"/);
    expect(() => parseMailDatasetText(change((value) => ((value.mails[0] as Record<string, unknown>)["edgeCases"] = ["spam"])))).toThrow(/edgeCases\[0\]/);
    expect(() => parseMailDatasetText(change((value) => ((value.mails[0] as Record<string, unknown>)["text"] = "")))).toThrow(/mails\[0\]\.text/);
    expect(() => parseMailDatasetText(change((value) => ((value.mails[0] as Record<string, unknown>)["fake"] = { confidence: 2 })))).toThrow(/fake\.confidence/);
    expect(() => parseMailDatasetText(change((value) => ((value.applications[0] as Record<string, unknown>)["appliedOn"] = "2026-02-30")))).toThrow(/applications\[0\]/);
    expect(() => parseMailDatasetText(change((value) => (value.mails.length = 0)))).toThrow(/non-empty/);
  });

  it("refuses a dataset that does not exist", () => {
    expect(() => loadMailDataset(join(temporary(), "missing"))).toThrow(JobRadarError);
  });

  it("validates the thresholds file", () => {
    const make = (changes: object) => JSON.stringify({ task: "mail-classification", classAccuracyMin: 0.9, companyAccuracyMin: 0.9, roleAccuracyMin: 0.9, matchAccuracyMin: 0.9, leakedMailsMax: 0, ...changes });
    expect(parseMailThresholdsText(make({}))).toMatchObject({ classAccuracyMin: 0.9, leakedMailsMax: 0 });
    expect(() => parseMailThresholdsText("x")).toThrow(/not valid JSON/);
    expect(() => parseMailThresholdsText(make({ task: "explanation" }))).toThrow(/thresholds\.task/);
    expect(() => parseMailThresholdsText(make({ matchAccuracyMin: 1.5 }))).toThrow(/matchAccuracyMin/);
    expect(() => parseMailThresholdsText(make({ leakedMailsMax: 0.5 }))).toThrow(/leakedMailsMax/);
  });
});

describe("eval command: --task mail-classification", () => {
  const NOW = new Date("2026-12-12T08:30:00.000Z");
  async function run(args: string[], io: { env?: Record<string, string>; transport?: Transport } = {}) {
    const recordDirectory = join(temporary(), "runs");
    let stdout = "";
    let stderr = "";
    const exitCode = await runEval(["--task", "mail-classification", ...args], { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text), recordDirectory, now: () => NOW, ...io });
    const files = (() => {
      try {
        return readdirSync(recordDirectory).sort();
      } catch {
        return [];
      }
    })();
    return { exitCode, stdout, stderr, recordDirectory, files };
  }

  it("prints the metrics, the confusion table and the redaction check, says that the fake classifier measures no model, and checks the committed thresholds", async () => {
    const { exitCode, stdout } = await run(["--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain(`task: mail-classification (fake provider fake-mail-classifier, model ${FAKE_MAIL_CLASSIFIER_MODEL}, prompt ${MAIL_CLASSIFICATION_PROMPT_VERSION})`);
    expect(stdout).toContain("24 invented mails (12 en, 12 de)");
    expect(stdout).toContain("Class accuracy: 0.917 (22 of 24");
    expect(stdout).toMatch(/rejection\s+0\s+0\s+5\s+0\s+1/);
    expect(stdout).toContain("Company accuracy: 0.958 (23 of 24");
    expect(stdout).toContain("Role accuracy: 0.917 (22 of 24");
    expect(stdout).toContain("Match accuracy: 0.958 (23 of 24");
    expect(stdout).toContain("Redaction: 0 of 24 mails keep an address, a number or a listed string");
    expect(stdout).toContain("The classifier is fake");
    expect(stdout).toContain("they say nothing about a real model");
    expect(stdout).toContain("Thresholds: all met.");
  });

  it("writes a run record in the form of the other records, and telemetry, with no mail, company, role or address", async () => {
    const { files, recordDirectory } = await run([]);
    expect(files).toEqual(["2026-12-12T08-30-00-000Z-mail-classification.json", "2026-12-12T08-30-00-000Z-mail-classification.telemetry.jsonl"]);
    const text = readFileSync(join(recordDirectory, files[0] ?? ""), "utf8");
    const record = JSON.parse(text) as MailRunRecord;
    expect(record).toMatchObject({
      schemaVersion: 1,
      task: "mail-classification",
      date: "2026-12-12T08:30:00.000Z",
      versions: { node: process.version },
      provider: "fake-mail-classifier",
      model: FAKE_MAIL_CLASSIFIER_MODEL,
      measuresModel: false,
      promptVersion: MAIL_CLASSIFICATION_PROMPT_VERSION,
      dataset: { mails: 24, applications: 8 },
      classAccuracy: { correct: 22, total: 24 },
      match: { correct: 23, total: 24 },
      redaction: { mailsWithLeaks: 0 },
      ai: { calls: 24, failedCalls: 0 },
    });
    for (const mail of golden.mails) {
      expect(text).not.toContain(mail.text.slice(0, 40));
      for (const secret of mail.sensitive) expect(text).not.toContain(secret);
    }
    for (const application of golden.applications) expect(text).not.toContain(application.snapshot.company);
    expect(readFileSync(join(recordDirectory, files[1] ?? ""), "utf8").trim().split("\n")).toHaveLength(24);
  });

  it("leaves no row in the results table", async () => {
    const { recordDirectory } = await run([]);
    let stdout = "";
    expect(runResultsTable(["--records", recordDirectory], { stdout: (text) => (stdout += text), stderr: () => undefined })).toBe(0);
    expect(stdout).not.toContain("mail-classification");
  });

  it("exits with 1 and names the metric when a threshold is missed, and checks no thresholds for a dataset of the user's", async () => {
    const strict = join(temporary(), "strict.json");
    writeFileSync(strict, JSON.stringify({ task: "mail-classification", classAccuracyMin: 1, companyAccuracyMin: 1, roleAccuracyMin: 1, matchAccuracyMin: 1, leakedMailsMax: 0 }));
    const missed = await run(["--thresholds", strict, "--no-record"]);
    expect(missed.exitCode).toBe(1);
    expect(missed.stdout).toContain("Thresholds: NOT met");
    expect(missed.stdout).toContain("class accuracy 0.9167 is below the threshold 1");
    const dataset = temporary();
    writeFileSync(join(dataset, "mails.json"), readFileSync(join(GOLDEN_MAIL_DATASET, "mails.json"), "utf8"));
    const unchecked = await run(["--dataset", dataset, "--no-record"]);
    expect(unchecked.exitCode).toBe(0);
    expect(unchecked.stdout).not.toContain("Thresholds:");
  });

  it("refuses the options of the other tasks, a provider without a model and a model without a provider with exit code 2", async () => {
    for (const option of [["--stage", "dense"], ["--search"], ["--profile", "x.json"], ["--update-baseline", "x.json"]]) {
      const { exitCode, stderr } = await run([...option, "--no-record"]);
      expect(exitCode).toBe(2);
      expect(stderr).toContain("option of another task");
    }
    expect((await run(["--provider", "ollama", "--no-record"])).stderr).toContain("--provider needs --model");
    expect((await run(["--model", "qwen3:14b", "--no-record"])).stderr).toContain("--model needs --provider");
    let matchingError = "";
    expect(await runEval(["--task", "matching", "--provider", "ollama"], { stdout: () => undefined, stderr: (text) => (matchingError += text) })).toBe(2);
    expect(matchingError).toContain("option of the mail-classification task and the explanation task");
    let stderr = "";
    expect(await runEval(["--task", "ranking"], { stdout: () => undefined, stderr: (text) => (stderr += text) })).toBe(2);
    expect(stderr).toContain("--task must be one of matching, explanation, mail-classification");
  });
});

describe("eval command: a real provider, with a transport that answers from a script", () => {
  const NOW = new Date("2026-12-12T08:30:00.000Z");
  // The key is invented; it only has to be recognisable in outputs.
  const KEY = "invented-anthropic-test-key";

  function transportAnswering(content: object): { transport: Transport; requests: TransportRequest[] } {
    const requests: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      requests.push(request);
      const body = JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 400, completion_tokens: 30, total_tokens: 430 } });
      return { status: 200, text: body, headers: {}, bytes: body.length };
    };
    return { transport, requests };
  }

  async function run(args: string[], io: { env?: Record<string, string>; transport?: Transport }) {
    const recordDirectory = join(temporary(), "runs");
    let stdout = "";
    let stderr = "";
    const exitCode = await runEval(["--task", "mail-classification", ...args], { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text), recordDirectory, now: () => NOW, ...io });
    return { exitCode, stdout, stderr, recordDirectory };
  }

  it("sends only redacted mails to the provider, writes a record that says it measures a model, and checks no committed thresholds", async () => {
    const { transport, requests } = transportAnswering({ class: "other", company: null, role: null, confidence: 0.5 });
    const { exitCode, stdout, recordDirectory } = await run(["--provider", "ollama", "--model", "qwen3:14b"], { transport });
    expect(exitCode).toBe(0);
    expect(requests).toHaveLength(24);
    const sent = requests.map((request) => request.body ?? "").join("\n");
    for (const mail of golden.mails) for (const secret of mail.sensitive) expect(sent).not.toContain(secret);
    expect(sent).toContain("[email]");
    expect(stdout).toContain("real provider ollama, model qwen3:14b");
    expect(stdout).toContain("A real model answered.");
    expect(stdout).not.toContain("The classifier is fake");
    expect(stdout).not.toContain("Thresholds:");
    const record = JSON.parse(readFileSync(join(recordDirectory, "2026-12-12T08-30-00-000Z-mail-classification.json"), "utf8")) as MailRunRecord;
    expect(record).toMatchObject({ provider: "ollama", model: "qwen3:14b", measuresModel: true, classAccuracy: { correct: 6, total: 24 }, ai: { calls: 24, inputTokens: 9600, outputTokens: 720 } });
  });

  it("reads the key of a keyed provider from the environment and sends it in the provider's header, never in the record", async () => {
    const requests: TransportRequest[] = [];
    const answer = JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ class: "other", company: null, role: null, confidence: 0.5 }) }], stop_reason: "end_turn", usage: { input_tokens: 400, output_tokens: 30 } });
    const transport: Transport = async (request) => {
      requests.push(request);
      return { status: 200, text: answer, headers: {}, bytes: answer.length };
    };
    const { exitCode, recordDirectory } = await run(["--provider", "anthropic", "--model", "claude-haiku-5-5"], { env: { JOB_RADAR_ANTHROPIC_API_KEY: KEY }, transport });
    expect(exitCode).toBe(0);
    expect(requests).toHaveLength(24);
    expect(requests.every((request) => request.headers["x-api-key"] === KEY)).toBe(true);
    for (const name of readdirSync(recordDirectory)) expect(readFileSync(join(recordDirectory, name), "utf8")).not.toContain(KEY);
  });

  it("stops before anything is sent when the key is missing or the model is not pinned", async () => {
    const { transport, requests } = transportAnswering({});
    const missing = await run(["--provider", "anthropic", "--model", "claude-haiku-5-5", "--no-record"], { env: {}, transport });
    expect(missing.exitCode).toBe(2);
    expect(missing.stderr).toContain("JOB_RADAR_ANTHROPIC_API_KEY is not set");
    const latest = await run(["--provider", "ollama", "--model", "qwen3", "--no-record"], { transport });
    expect(latest.exitCode).toBe(2);
    expect(latest.stderr).toContain("--model:");
    expect(requests).toHaveLength(0);
  });

  it("prints what a real run cost, and stops with exit code 3 before a request would pass the cost ceiling", async () => {
    const answer = JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ class: "other", company: null, role: null, confidence: 0.5 }) }], stop_reason: "end_turn", usage: { input_tokens: 400, output_tokens: 30 } });
    const requests: TransportRequest[] = [];
    const transport: Transport = async (request) => {
      requests.push(request);
      return { status: 200, text: answer, headers: {}, bytes: answer.length };
    };
    const env = { JOB_RADAR_ANTHROPIC_API_KEY: KEY };
    const within = await run(["--provider", "anthropic", "--model", "claude-haiku-5-5", "--no-record"], { env, transport });
    expect(within.exitCode).toBe(0);
    expect(within.stdout).toContain("Cost: about");
    requests.length = 0;
    const over = await run(["--provider", "anthropic", "--model", "claude-haiku-5-5", "--cost-ceiling", "0.0001", "--no-record"], { env, transport });
    expect(over.exitCode).toBe(3);
    expect(over.stderr).toContain("COST_LIMIT_EXCEEDED");
    expect(requests).toHaveLength(0);
    const fake = await run(["--cost-ceiling", "1", "--no-record"], { transport });
    expect(fake.exitCode).toBe(2);
  });
});
