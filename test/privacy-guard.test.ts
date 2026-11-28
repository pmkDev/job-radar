import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findPrivacyIssues, scanForPrivacyIssues } from "./support/privacy-guard.js";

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
      credentials: { gmailOAuth2: { id: "aB3dE5fG7hI9", name: "Gmail account" } },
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
    ["a credential referenced by ID string", { nodes: [{ credentials: "aB3dE5fG7hI9" }] }, "n8n credential reference"],
    ["an n8n cloud URL", { url: "https://someone.app.n8n.cloud/webhook/abc" }, "n8n cloud URL someone.app.n8n.cloud"],
    ["a bearer token", { headers: { Authorization: "Bearer sk-live-1234567890abcdef" } }, "bearer token"],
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
