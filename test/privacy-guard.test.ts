import { describe, expect, it } from "vitest";
import { findPrivacyIssues } from "./support/privacy-guard.js";

describe("privacy guard", () => {
  it("flags an email address", () => {
    const issues = findPrivacyIssues("examples/n8n/workflow.json", '{"sendTo": "jane.doe@gmail.com"}');
    expect(issues).toEqual([
      "examples/n8n/workflow.json: email address jane.doe@gmail.com",
    ]);
  });

  it("allows invented addresses at reserved example domains", () => {
    const content = '{"sendTo": "you@example.com", "cc": "team@mail.example.org"}';
    expect(findPrivacyIssues("examples/n8n/workflow.json", content)).toEqual([]);
  });

  it("flags n8n credential references", () => {
    const node = JSON.stringify({
      name: "Send email",
      credentials: { gmailOAuth2: { id: "aB3dE5fG7hI9", name: "Gmail account" } },
    });
    expect(findPrivacyIssues("examples/n8n/workflow.json", node)).toEqual([
      "examples/n8n/workflow.json: n8n credential reference gmailOAuth2",
    ]);
  });

  it("flags the n8n instance ID that identifies the exporting account", () => {
    const meta = JSON.stringify({ meta: { instanceId: "9f86d081884c7d659a2feaa0c55ad015" } });
    expect(findPrivacyIssues("examples/n8n/workflow.json", meta)).toEqual([
      "examples/n8n/workflow.json: n8n instanceId",
    ]);
  });

  it("accepts a sanitized node with placeholder credentials removed", () => {
    const node = JSON.stringify({ name: "Send email", parameters: { sendTo: "you@example.com" } });
    expect(findPrivacyIssues("examples/n8n/workflow.json", node)).toEqual([]);
  });
});
