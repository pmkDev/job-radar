// @vitest-environment happy-dom
import { explanationStoreOn, fakeAiProvider, memoryDocumentStore, parseProfile, PROFILE_SCHEMA_VERSION, type AiProvider, type ProfileVariant, type StructuredAnswer } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExplanationBatch } from "../src/components/ExplanationBatch.js";
import type { ExplainActions } from "../src/components/ExplainFit.js";
import { en } from "../src/i18n/en.js";

const variant: ProfileVariant = { id: "lead", label: "Engineering lead", targetRole: "Role lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["skill-ts"] };
const profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "batch-stale",
  profileVersion: 1,
  master: { positions: [], skills: [{ id: "skill-ts", name: "TypeScript", years: 6 }], languages: [], education: [], certifications: [], contact: [] },
  variants: [variant],
});
const postings = [
  { id: "board:1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH" },
  { id: "board:2", title: "Data Analyst", company: "Globex Example" },
];
const verdict = (score: number) => JSON.stringify({ mustHavesMet: [], mustHavesMissing: [], niceToHavesMet: [], niceToHavesMissing: [], impression: "A fit.", score });

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

describe("a batch made for an older profile version or model", () => {
  it.each([
    ["profile version", { profileVersion: 2 }],
    ["model", { model: "claude-opus-5-5" }],
  ])("never reports a score after the %s changed", async (_name, change) => {
    const held: { release?: () => void } = {};
    let calls = 0;
    const fake = fakeAiProvider({ structured: [verdict(81), verdict(82)] });
    const provider: AiProvider = {
      ...fake.provider,
      async generateStructured(request): Promise<StructuredAnswer> {
        calls += 1;
        if (calls === 1) await new Promise<void>((resolve) => (held.release = resolve));
        return fake.provider.generateStructured!(request);
      },
    };
    const scores: number[] = [];
    const actions = (profileVersion: number, model: string): ExplainActions => ({
      variants: profile.variants,
      master: profile.master,
      setting: { provider: "anthropic", model, enabled: true, costLimitUsd: 100 },
      plan: { ready: true, provider: "anthropic", model },
      providerFor: () => provider,
      store: explanationStoreOn(memoryDocumentStore()),
      profileVersion,
    });
    const show = (profileVersion: number, model: string) =>
      render(<ExplanationBatch messages={en} postings={postings} ticked={0} actions={actions(profileVersion, model)} loadText={async () => "Must-haves\nTypeScript: You know it."} onScore={(_posting, _variant, score) => scores.push(score)} />, container!);
    container = document.createElement("div");
    document.body.append(container);
    act(() => show(1, "claude-sonnet-5-5"));
    act(() => container!.querySelector<HTMLButtonElement>("button.explain-batch")!.click());
    await vi.waitFor(() => { expect(held.release).toBeDefined(); });
    act(() => show("profileVersion" in change ? change.profileVersion : 1, "model" in change ? change.model : "claude-sonnet-5-5"));
    held.release?.();
    await vi.waitFor(() => expect(container!.querySelector('[data-part="summary"]')?.textContent).toContain("Stopped"));
    expect(scores).toEqual([]);
    expect(calls).toBe(1);
  });
});
