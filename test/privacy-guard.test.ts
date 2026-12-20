import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findBaselineIssues,
  findDatasetIssues,
  findJobDataIssues,
  findLocalDataPathIssues,
  findPrivacyIssues,
  findSecretIssues,
  isApplicationHistoryText,
  sampleDataPaths,
  scanForPrivacyIssues,
  scanForSecretIssues,
} from "./support/privacy-guard.js";

const FILE = "examples/n8n/workflow.json";

describe("privacy guard", () => {
  it("flags an email address", () => {
    const issues = findPrivacyIssues(FILE, '{"sendTo": "jane.doe@personal-mail.net"}');
    expect(issues).toEqual([
      `${FILE}: email address jane.doe@personal-mail.net`,
    ]);
  });

  it("allows invented addresses at reserved example domains", () => {
    const content = '{"sendTo": "you@example.com", "cc": "team@mail.example.org"}';
    expect(findPrivacyIssues(FILE, content)).toEqual([]);
  });

  it("flags n8n credential references", () => {
    const node = JSON.stringify({
      name: "Send email",
      credentials: { gmailOAuth2: { id: "PLACEHOLDER-ID", name: "Gmail account" } },
    });
    expect(findPrivacyIssues(FILE, node)).toEqual([
      `${FILE}: n8n credential reference gmailOAuth2`,
    ]);
  });

  it("flags the n8n instance ID that identifies the exporting account", () => {
    const meta = JSON.stringify({ meta: { instanceId: "9f86d081884c7d659a2feaa0c55ad015" } });
    expect(findPrivacyIssues(FILE, meta)).toEqual([
      `${FILE}: n8n instanceId`,
    ]);
  });

  it("accepts a sanitized node with placeholder credentials removed", () => {
    const node = JSON.stringify({ name: "Send email", parameters: { sendTo: "you@example.com" } });
    expect(findPrivacyIssues(FILE, node)).toEqual([]);
  });

  it.each([
    ["pinned execution data", { pinData: { "Fetch posting": [{ json: { note: "x" } }] } }, "n8n pinData"],
    ["a webhook ID", { nodes: [{ webhookId: "0f1e2d3c-4b5a" }] }, "n8n webhookId"],
    ["a credential referenced by ID string", { nodes: [{ credentials: "PLACEHOLDER-ID" }] }, "n8n credential reference"],
    ["an n8n cloud URL", { url: "https://someone.app.n8n.cloud/webhook/abc" }, "n8n cloud URL someone.app.n8n.cloud"],
    ["a bearer token", { headers: { Authorization: `Bearer ${"x".repeat(24)}` } }, "bearer token"],
  ])("flags %s", (_label, data, issue) => {
    expect(findPrivacyIssues(FILE, JSON.stringify(data))).toEqual([`${FILE}: ${issue}`]);
  });

  it("allows empty pinData, which every n8n export carries", () => {
    expect(findPrivacyIssues(FILE, JSON.stringify({ pinData: {} }))).toEqual([]);
  });

  it("finds a planted file anywhere below a scanned directory", () => {
    const root = mkdtempSync(join(tmpdir(), "privacy-guard-"));
    mkdirSync(join(root, "examples", "n8n"), { recursive: true });
    writeFileSync(join(root, "examples", "n8n", "planted.json"), '{"to": "jane.doe@personal-mail.net"}');
    expect(scanForPrivacyIssues(root, ["examples"])).toEqual([
      "examples/n8n/planted.json: email address jane.doe@personal-mail.net",
    ]);
  });
});

describe("privacy guard: secrets", () => {
  const FILE = "packages/sources/src/example.ts";
  const value = "a1B2c3D4".repeat(4);

  it.each([
    ["a bearer value", `const header = "Bearer ${value}";`, "bearer value"],
    ["an API key header", `headers: { "x-api-key": "${value}" }`, "API key value"],
    ["an API key assignment in docs", `Set api_key = ${value} before running.`, "API key value"],
    ["a token assignment", `const token = '${value}';`, "API key value"],
    ["a GitHub token", `use ghp_${"a1B2c3".repeat(6)} to clone`, "token with a known prefix"],
    ["a lower-case bearer value", `Authorization: bearer ${value}`, "bearer value"],
    ["a key that only ends in an invented word", `api_key: ${"ab12".repeat(4)}_example`, "API key value"],
    ["a secret key prefix", `OPENAI=sk-${value}`, "token with a known prefix"],
  ])("flags %s", (_label, content, issue) => {
    expect(findSecretIssues(FILE, content)).toEqual([`${FILE}: ${issue}`]);
  });

  it.each([
    ["an environment reference", "const key = process.env.JOB_RADAR_BA_API_KEY;"],
    ["a CI secret reference", "GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}"],
    ["an empty value in an example environment file", "JOB_RADAR_BA_API_KEY="],
    ["a placeholder in angle brackets", "Authorization: Bearer <your token>"],
    ["an invented value", 'const credentials = { "api-key": "invented-secret-value" };'],
    ["a short value", "const token = 'abc';"],
    ["a word that only contains token", "const tokens = tokenize(file.text);"],
  ])("allows %s", (_label, content) => {
    expect(findSecretIssues(FILE, content)).toEqual([]);
  });
});

describe("privacy guard: job data and local data files", () => {
  it("flags a file that looks like a snapshot", () => {
    const snapshot = JSON.stringify({ fetchedAt: "2026-01-01T00:00:00.000Z", sources: [], jobs: [] });
    expect(findJobDataIssues("data/out.json", snapshot)).toEqual(["data/out.json: job snapshot"]);
  });

  it("allows a recorded board response, which has jobs but no source statuses", () => {
    expect(findJobDataIssues("packages/sources/test/fixtures/board.json", JSON.stringify({ jobs: [] }))).toEqual([]);
  });

  it("ignores files that are not JSON", () => {
    expect(findJobDataIssues("README.md", "jobs and sources")).toEqual([]);
  });

  it.each([
    [".job-radar/companies.json", "local data"],
    [".job-radar/snapshot.json", "local data"],
    [".job-radar/presets.json", "local data"],
    [".job-radar/cache/abc.json", "local data"],
    ["companies.json", "company list"],
    ["config/companies.local.json", "company list"],
    [".env", "environment file"],
    [".env.local", "environment file"],
    [".env.docker", "environment file"],
    [".env.docker.local", "environment file"],
    ["apps/cli/.env", "environment file"],
    ["profile.local.json", "local profile"],
  ])("flags the tracked file %s", (path, kind) => {
    expect(findLocalDataPathIssues([path])).toEqual([`${path}: ${kind} must not be tracked`]);
  });

  it.each([".env.example", ".env.docker.example", "profile.example.json", "packages/sources/src/starter-companies.ts", "docs/starter-companies.md"])(
    "allows the tracked file %s",
    (path) => {
      expect(findLocalDataPathIssues([path])).toEqual([]);
    },
  );
});

describe("privacy guard: sample data locations", () => {
  it("covers the fixtures of every workspace, also when the root lists workspace globs", () => {
    const root = mkdtempSync(join(tmpdir(), "privacy-guard-"));
    writeFileSync(join(root, "package.json"), JSON.stringify({ workspaces: ["packages/*", "apps/web"] }));
    for (const workspace of ["packages/alpha", "packages/beta", "apps/web"]) {
      mkdirSync(join(root, workspace, "test", "fixtures"), { recursive: true });
    }
    expect(sampleDataPaths(root)).toEqual(
      expect.arrayContaining([
        "packages/alpha/test/fixtures",
        "packages/beta/test/fixtures",
        "apps/web/test/fixtures",
        "examples",
        "test/fixtures",
        "profile.example.json",
      ]),
    );
  });

  it("finds a planted email in the fixtures of a workspace that a glob lists", () => {
    const root = mkdtempSync(join(tmpdir(), "privacy-guard-"));
    writeFileSync(join(root, "package.json"), JSON.stringify({ workspaces: ["packages/*"] }));
    mkdirSync(join(root, "packages", "alpha", "test", "fixtures"), { recursive: true });
    writeFileSync(join(root, "packages", "alpha", "test", "fixtures", "planted.json"), '{"to": "jane.doe@personal-mail.net"}');
    expect(scanForPrivacyIssues(root, sampleDataPaths(root))).toEqual([
      "packages/alpha/test/fixtures/planted.json: email address jane.doe@personal-mail.net",
    ]);
  });
});

describe("privacy guard: rating datasets", () => {
  const dataset = JSON.stringify({ schemaVersion: 1, criteria: "", labels: [{ schemaVersion: 1, variantId: "a", rating: 2, ratedOn: "2026-12-01", snapshot: { id: "x", text: "t" } }] });
  const read = () => dataset;

  it.each(["datasets/local/ratings.json", "datasets/local/nested/notes.txt", "datasets/local/.keep"])("flags the tracked file %s in the local dataset folder", (path) => {
    expect(findDatasetIssues([path], () => "")).toEqual([`${path}: local dataset must not be tracked`]);
  });

  it.each(["ratings.json", "docs/my-labels.json", "packages/core/src/export.json", "exports/job-radar-labels-2026-12-06.json"])("flags a dataset file outside the fixtures: %s", (path) => {
    expect(findDatasetIssues([path], read)).toEqual([`${path}: label dataset outside the invented fixtures`]);
  });

  it.each(["packages/core/test/fixtures/label-dataset.json", "test/fixtures/datasets/invented.json", "apps/web/test/fixtures/labels.json"])("allows a dataset file in the invented fixtures: %s", (path) => {
    expect(findDatasetIssues([path], read)).toEqual([]);
  });

  it("flags an export of all data that carries the ratings", () => {
    const backup = JSON.stringify({ format: "job-radar-export", formatVersion: 1, stores: { labels: JSON.parse(dataset) } });
    expect(findDatasetIssues(["job-radar-export-2026-12-06.json"], () => backup)).toEqual(["job-radar-export-2026-12-06.json: label dataset outside the invented fixtures"]);
  });

  describe("application histories", () => {
    const snapshot = { id: "fakeboard:p1", text: "t" };
    const applications = JSON.stringify({ schemaVersion: 1, applications: [{ schemaVersion: 1, id: "fakeboard:p1", appliedOn: "2026-12-01", snapshot, notes: "n", events: [{ kind: "applied", on: "2026-12-01" }] }] });
    const outcomes = JSON.stringify({ schemaVersion: 1, outcomes: [{ variantId: "a", outcome: "invited", snapshot }] });

    it.each([["the applications", applications], ["the outcomes", outcomes]])("flags %s outside the invented fixtures", (_name, content) => {
      expect(findDatasetIssues(["applications.json"], () => content)).toEqual(["applications.json: application history outside the invented fixtures"]);
      expect(findDatasetIssues(["docs/outcomes-2026.json"], () => content)).toEqual(["docs/outcomes-2026.json: application history outside the invented fixtures"]);
    });

    it("flags an export of all data that carries the applications", () => {
      const backup = JSON.stringify({ format: "job-radar-export", formatVersion: 1, stores: { applications: JSON.parse(applications) } });
      expect(findDatasetIssues(["job-radar-export-2026-12-12.json"], () => backup)).toEqual(["job-radar-export-2026-12-12.json: application history outside the invented fixtures"]);
    });

    it("allows them in the invented fixtures", () => {
      expect(findDatasetIssues(["packages/core/test/fixtures/application-history.json"], () => applications)).toEqual([]);
    });

    it("does not take other JSON for an application history", () => {
      expect(isApplicationHistoryText(JSON.stringify({ schemaVersion: 1, applications: [] }))).toBe(false);
      expect(isApplicationHistoryText(JSON.stringify({ schemaVersion: 1, applications: ["a"], name: "package" }))).toBe(false);
      expect(isApplicationHistoryText("{ not json")).toBe(false);
    });
  });

  it("does not take other JSON for a dataset", () => {
    expect(findDatasetIssues(["schema.json"], () => JSON.stringify({ schemaVersion: 1, labels: [] }))).toEqual([]);
    const other = JSON.stringify({ schemaVersion: 1, labels: ["a", "b"], name: "package" });
    expect(findDatasetIssues(["config.json"], () => other)).toEqual([]);
    expect(findDatasetIssues(["config.json"], () => "{ not json")).toEqual([]);
  });

  it("finds an email and a key value planted in a dataset fixture", () => {
    const root = mkdtempSync(join(tmpdir(), "privacy-guard-"));
    writeFileSync(join(root, "package.json"), JSON.stringify({ workspaces: ["packages/*"] }));
    mkdirSync(join(root, "packages", "alpha", "test", "fixtures"), { recursive: true });
    const planted = JSON.stringify({ schemaVersion: 1, criteria: "Contact jane.doe@personal-mail.net, api_key = " + "a1B2c3D4".repeat(4), labels: [] });
    writeFileSync(join(root, "packages", "alpha", "test", "fixtures", "labels.json"), planted);
    const paths = sampleDataPaths(root);
    expect(scanForPrivacyIssues(root, paths)).toEqual(["packages/alpha/test/fixtures/labels.json: email address jane.doe@personal-mail.net"]);
    expect(scanForSecretIssues(root, paths)).toEqual(["packages/alpha/test/fixtures/labels.json: API key value"]);
  });
});

describe("baseline guard", () => {
  const SHA = "a".repeat(64);
  const PATH = "apps/eval/baselines/bm25-golden.json";
  const baseline = (change: (copy: Record<string, any>) => void = () => undefined): string => {
    const copy: Record<string, any> = {
      schemaVersion: 1,
      date: "2026-12-12T08:30:00.000Z",
      stage: "bm25",
      ks: { recall: 100, precision: 20, ndcg: 20 },
      runSchemaVersion: 1,
      labelSchema: 1,
      profileSchema: 1,
      models: ["fake-reranker-v1"],
      embeddingModel: null,
      promptVersion: null,
      dataset: { labels: 228, postings: 114, sha256: SHA },
      metrics: { mean: { recall: 1, precision: 0.7, ndcg: 0.8, mrr: 1 } },
    };
    change(copy);
    return JSON.stringify(copy);
  };

  it("accepts aggregate numbers, models and dates of the golden dataset", () => {
    expect(findBaselineIssues(PATH, baseline(), SHA)).toEqual([]);
  });

  it("flags a dataset other than the golden one", () => {
    expect(findBaselineIssues(PATH, baseline((copy) => (copy["dataset"].sha256 = "b".repeat(64))), SHA)).toEqual([`${PATH}: baseline was not measured on the invented golden dataset`]);
  });

  it("flags extra keys, text in the metrics and long or spaced model names", () => {
    expect(findBaselineIssues(PATH, baseline((copy) => (copy["notes"] = "applied to a real company")), SHA)).toEqual([`${PATH}: baseline key notes is not allowed`]);
    expect(findBaselineIssues(PATH, baseline((copy) => (copy["dataset"].title = "x")), SHA)).toEqual([`${PATH}: baseline dataset key title is not allowed`]);
    expect(findBaselineIssues(PATH, baseline((copy) => (copy["metrics"].mean.company = "Acme")), SHA)).toHaveLength(1);
    expect(findBaselineIssues(PATH, baseline((copy) => (copy["models"] = ["a note about an application"])), SHA)).toHaveLength(1);
  });

  it("flags a file that is not an object", () => {
    expect(findBaselineIssues(PATH, "[]", SHA)).toHaveLength(1);
    expect(findBaselineIssues(PATH, "nope", SHA)).toHaveLength(1);
  });
});
