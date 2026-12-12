import { describe, expect, it } from "vitest";
import type { Label, LabelDataset } from "@job-radar/core";
import { loadDataset } from "../src/dataset-files.js";
import { SPLIT_RULE, splitDataset } from "../src/split.js";
import { goldenFolder } from "./support.js";

const golden = loadDataset(goldenFolder);
const keyOf = (label: Label): string => `${label.variantId}|${label.snapshot.id}`;

function countsByStratum(labels: readonly Label[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(`${label.variantId}|${label.rating}`, (counts.get(`${label.variantId}|${label.rating}`) ?? 0) + 1);
  return counts;
}

describe("splitDataset", () => {
  it("is the same on every run for the same dataset", () => {
    const first = splitDataset(golden.dataset);
    const second = splitDataset(structuredClone(golden.dataset));
    expect(second).toEqual(first);
  });

  it("does not depend on the order of the labels in the file", () => {
    const reversed: LabelDataset = { ...golden.dataset, labels: [...golden.dataset.labels].reverse() };
    const testOf = (dataset: LabelDataset): string[] => splitDataset(dataset).test.labels.map(keyOf).sort();
    expect(testOf(reversed)).toEqual(testOf(golden.dataset));
  });

  it("puts every label in exactly one part and keeps the order of the file", () => {
    const { train, test } = splitDataset(golden.dataset);
    expect(train.labels.length + test.labels.length).toBe(golden.dataset.labels.length);
    const all = [...train.labels, ...test.labels].map(keyOf).sort();
    expect(all).toEqual(golden.dataset.labels.map(keyOf).sort());
    const position = new Map(golden.dataset.labels.map((label, index) => [label, index]));
    for (const part of [train, test]) {
      const indexes = part.labels.map((label) => position.get(label) ?? -1);
      expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    }
  });

  it("is stratified by variant and rating: every group gives its rounded share to the test set", () => {
    const all = countsByStratum(golden.dataset.labels);
    const test = countsByStratum(splitDataset(golden.dataset).test.labels);
    expect(all.size).toBe(8);
    for (const [stratum, size] of all) expect(test.get(stratum) ?? 0).toBe(Math.round(size * SPLIT_RULE.testShare));
    for (const [stratum] of all) expect(test.get(stratum) ?? 0).toBeGreaterThan(0);
  });

  it("keeps a group of one label in the training set", () => {
    const [first] = golden.dataset.labels;
    if (first === undefined) throw new Error("the golden dataset has no label");
    const { train, test } = splitDataset({ ...golden.dataset, labels: [first] });
    expect(train.labels).toHaveLength(1);
    expect(test.labels).toHaveLength(0);
  });
});
