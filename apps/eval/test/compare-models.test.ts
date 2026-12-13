import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AI_TASKS, BROWSER_EMBEDDING_MODEL_ID, BROWSER_MODEL, BROWSER_MODEL_CANDIDATES, textHash } from "@job-radar/core";
import { runEval, type EvalIo } from "../src/eval.js";
import type { ComparisonRecord } from "../src/model-comparison-record.js";
import { embeddingModelName, type CreateExtractor } from "../src/node-embedder.js";

async function compare(args: string[], models?: EvalIo["models"]) {
  const recordDirectory = join(mkdtempSync(join(tmpdir(), "job-radar-compare-")), "runs");
  let stdout = "";
  let stderr = "";
  const exitCode = await runEval(["--compare-models", ...args], {
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    recordDirectory,
    now: () => new Date("2026-12-12T08:30:00.000Z"),
    ...(models === undefined ? {} : { models }),
  });
  let files: string[] = [];
  try {
    files = readdirSync(recordDirectory).sort();
  } catch {
    // No record directory: nothing was written.
  }
  const read = (name: string): unknown => JSON.parse(readFileSync(join(recordDirectory, name), "utf8"));
  return { exitCode, stdout, stderr, files, read };
}

describe("eval --compare-models with the fake models (what CI runs)", () => {
  it("prints both candidates side by side on the invented golden dataset and says that the models are fake", async () => {
    const { exitCode, stdout } = await compare(["--fake-models", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("Fake models: two hashing models stand in for the candidates");
    expect(stdout).toMatch(/model\s+revision\s+date\s+Recall@100\s+Precision@20\s+nDCG@20\s+MRR/);
    for (const candidate of BROWSER_MODEL_CANDIDATES) expect(stdout).toMatch(new RegExp(`${candidate.id}\\s+fake\\s+2026-12-12\\s+\\d\\.\\d{3}`));
    expect(stdout).toContain("Split (stratified-hash)");
    // Nothing real was measured: no model is called better and no change of the default is suggested.
    expect(stdout).toContain("Result: not a measurement");
    expect(stdout).not.toMatch(/is better \(/);
    expect(stdout).not.toContain("To change the default");
    expect(stdout).toContain("Backend: the eval runs the models on onnxruntime-node");
  });

  it("writes one run record per model and one for the comparison, with the date, models, commits and the decision", async () => {
    const { exitCode, files, read } = await compare(["--fake-models"]);
    expect(exitCode).toBe(0);
    expect(files).toEqual([
      "2026-12-12T08-30-00-000Z-dense-search-compare-onnx-community-embeddinggemma-300m-onnx.json",
      "2026-12-12T08-30-00-000Z-dense-search-compare-xenova-multilingual-e5-small.json",
      "2026-12-12T08-30-00-000Z-dense-search-compare.json",
    ]);
    const summary = read("2026-12-12T08-30-00-000Z-dense-search-compare.json") as ComparisonRecord;
    expect(summary).toMatchObject({ date: "2026-12-12T08:30:00.000Z", stage: "dense", fakeModels: true, decision: { defaultId: BROWSER_EMBEDDING_MODEL_ID } });
    expect(summary.models.map((model) => model.id)).toEqual(BROWSER_MODEL_CANDIDATES.map((candidate) => candidate.id));
    expect(summary.models.map((model) => model.embeddingModel)).toEqual(["fake-hashing-v1", "fake-hashing-v2"]);
    const single = read("2026-12-12T08-30-00-000Z-dense-search-compare-xenova-multilingual-e5-small.json");
    expect(single).toEqual(summary.models[0]?.run);
    expect(single).toMatchObject({ stage: "dense", embeddingModel: "fake-hashing-v1", search: { split: { rule: { name: "stratified-hash" } } } });
  });

  it("compares the fused stage too, and measures the same split", async () => {
    const { exitCode, stdout } = await compare(["--fake-models", "--stage", "fused", "--no-record"]);
    expect(exitCode).toBe(0);
    expect(stdout).toContain("stage fused");
  });

  it("refuses the options that do not belong to a comparison, a stage it cannot compare, and fake-only options without it", async () => {
    for (const args of [["--search"], ["--thresholds", "x.json"], ["--query-builder", "goals"], ["--update-baseline", "x.json"], ["--stage", "bm25"], ["--stage", "reranked"], ["--revision", "no-equals"], ["--revision", "Invented/model=" + "a".repeat(40)]]) {
      const { exitCode, stderr } = await compare(["--fake-models", "--no-record", ...args]);
      expect(exitCode, args.join(" ")).toBe(2);
      expect(stderr).toMatch(/INVALID_OPTION/);
    }
    let stderr = "";
    const exitCode = await runEval(["--fake-models"], { stdout: () => {}, stderr: (text) => (stderr += text) });
    expect(exitCode).toBe(2);
    expect(stderr).toContain("belong to --compare-models");
  });

  it("refuses --fake-models and --revision on the outcomes runs instead of ignoring them", async () => {
    for (const args of [["--outcomes", "x", "--fake-models"], ["--local-outcomes", "x", "--revision", "a=b"], ["--export-outcomes", "x", "--fake-models"]]) {
      let stderr = "";
      const exitCode = await runEval(args, { stdout: () => {}, stderr: (text) => (stderr += text) });
      expect(exitCode, args.join(" ")).toBe(2);
      expect(stderr, args.join(" ")).toContain("belong to --compare-models");
    }
  });
});

describe("eval --compare-models with the real models, replaced by a fake extractor (no weights)", () => {
  const gemmaId = BROWSER_MODEL_CANDIDATES[1]?.id ?? "";
  const gemmaCommit = "fedcba9876543210fedcba9876543210fedcba98";

  /** An extractor that gives each text a hashed bag of its words, and notes which model it was loaded for and what texts it saw. */
  function extractors() {
    const loaded: string[] = [];
    const seen = new Map<string, string[]>();
    const createExtractor: CreateExtractor = async (candidate, revision) => {
      loaded.push(`${candidate.id}@${revision}`);
      return async (texts) => {
        seen.set(candidate.id, [...(seen.get(candidate.id) ?? []), ...texts]);
        return {
          tolist: () =>
            texts.map((text) => {
              const vector = new Array<number>(64).fill(0);
              for (const word of text.toLowerCase().split(/\W+/).filter(Boolean)) vector[Number.parseInt(textHash(word).slice(0, 4), 16) % 64] = (vector[Number.parseInt(textHash(word).slice(0, 4), 16) % 64] ?? 0) + 1;
              return vector;
            }),
        };
      };
    };
    return { createExtractor, loaded, seen };
  }

  it("runs the app's model at the pinned commit, the other at the commit the host names, with each model's prefix, and records both commits", async () => {
    const { createExtractor, loaded, seen } = extractors();
    const asked: string[] = [];
    const fetchJson = async (address: string) => {
      asked.push(address);
      return { ok: true, status: 200, json: async () => ({ sha: gemmaCommit }) };
    };
    const { exitCode, stdout, files, read } = await compare([], { createExtractor, fetchJson });
    expect(exitCode).toBe(0);
    expect(asked).toEqual([`https://huggingface.co/api/models/${gemmaId}`]);
    expect(loaded).toEqual([`${BROWSER_MODEL.id}@${BROWSER_MODEL.revision}`, `${gemmaId}@${gemmaCommit}`]);
    expect(stdout).toContain(BROWSER_MODEL.revision.slice(0, 12));
    expect(stdout).toContain(gemmaCommit.slice(0, 12));
    expect(stdout).not.toContain("Fake models");
    expect(stdout).toContain("Backend: the eval runs the models on onnxruntime-node");
    expect((seen.get(BROWSER_MODEL.id) ?? []).every((text) => text.startsWith("query: "))).toBe(true);
    expect((seen.get(gemmaId) ?? []).every((text) => text.startsWith("task: sentence similarity | query: "))).toBe(true);
    const summary = read(files.find((name) => name.endsWith("-compare.json")) ?? "") as ComparisonRecord;
    expect(summary.fakeModels).toBe(false);
    expect(summary.models.map((model) => [model.id, model.revision, model.embeddingModel])).toEqual([
      [BROWSER_MODEL.id, BROWSER_MODEL.revision, embeddingModelName(BROWSER_MODEL.id, BROWSER_MODEL.revision)],
      [gemmaId, gemmaCommit, embeddingModelName(gemmaId, gemmaCommit)],
    ]);
  });

  it("takes a commit given with --revision and asks the host for nothing", async () => {
    const { createExtractor, loaded } = extractors();
    const fetchJson = async () => {
      throw new Error("the host must not be asked");
    };
    const { exitCode } = await compare(["--no-record", "--revision", `${gemmaId}=${gemmaCommit}`], { createExtractor, fetchJson });
    expect(exitCode).toBe(0);
    expect(loaded[1]).toBe(`${gemmaId}@${gemmaCommit}`);
  });

  it("fails with a message that names --revision when the model host cannot be reached, and writes no record", async () => {
    const { createExtractor } = extractors();
    const { exitCode, stderr, files } = await compare([], { createExtractor, fetchJson: async () => Promise.reject(new TypeError("fetch failed")) });
    expect(exitCode).toBe(1);
    expect(stderr).toContain("NETWORK");
    expect(stderr).toContain(`--revision ${gemmaId}=<commit>`);
    expect(files).toEqual([]);
  });
});

describe("the default browser model is one constant that the app and the runner both read", () => {
  it("is the model of the task registry (the app's default), of the app's pin, and the default of the comparison", async () => {
    expect(AI_TASKS.embedding.defaults.model).toBe(BROWSER_EMBEDDING_MODEL_ID);
    expect(BROWSER_MODEL.id).toBe(BROWSER_EMBEDDING_MODEL_ID);
    expect(BROWSER_MODEL_CANDIDATES.map((candidate) => candidate.id)).toContain(BROWSER_EMBEDDING_MODEL_ID);
    const { stdout, files, read } = await compare(["--fake-models"]);
    expect(stdout).toContain(BROWSER_EMBEDDING_MODEL_ID);
    const summary = read(files.find((name) => name.endsWith("-compare.json")) ?? "") as ComparisonRecord;
    expect(summary.decision.defaultId).toBe(BROWSER_EMBEDDING_MODEL_ID);
  });

  it("gives the app's model the prefix that the app puts in front of every text", () => {
    const candidate = BROWSER_MODEL_CANDIDATES.find((entry) => entry.id === BROWSER_MODEL.id);
    expect(BROWSER_MODEL.textPrefix).toBe(candidate?.textPrefix);
    expect(BROWSER_MODEL.textPrefix).toBe("query: ");
  });

});
