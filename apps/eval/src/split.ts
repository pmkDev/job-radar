import { createHash } from "node:crypto";
import type { LabelDataset } from "@job-radar/core";

/**
 * The fixed split rule. It is data, so a run record can store it and a later reader knows how the numbers were made.
 * Changing any of its values changes which postings are tested: treat that like changing the dataset.
 */
export const SPLIT_RULE = {
  name: "stratified-hash",
  testShare: 0.25,
  strata: "variant and rating",
  description:
    "Labels are grouped by variant and rating. Within a group they are ordered by the SHA-256 of variant id, rating and posting id; the first round(25% of the group) labels form the test set, the rest the training set. No random numbers, no dependence on the order of the file.",
} as const;

export type SplitRule = typeof SPLIT_RULE;

export interface DatasetSplit {
  train: LabelDataset;
  test: LabelDataset;
}

const orderKey = (variantId: string, rating: number, postingId: string): string => createHash("sha256").update(`${variantId}\n${rating}\n${postingId}`).digest("hex");

/**
 * Splits the labels of a dataset into a training and a test set by `SPLIT_RULE`. The result depends only on the variant,
 * rating and posting id of each label, so it is the same on every run for the same dataset, and each part keeps the order
 * of the labels in the file. A group of one label goes to the training set.
 */
export function splitDataset(dataset: LabelDataset): DatasetSplit {
  const groups = new Map<string, { index: number; key: string }[]>();
  dataset.labels.forEach((label, index) => {
    const group = `${label.variantId}\n${label.rating}`;
    const members = groups.get(group) ?? [];
    members.push({ index, key: orderKey(label.variantId, label.rating, label.snapshot.id) });
    groups.set(group, members);
  });
  const testIndexes = new Set<number>();
  for (const members of groups.values()) {
    members.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index));
    for (const member of members.slice(0, Math.round(members.length * SPLIT_RULE.testShare))) testIndexes.add(member.index);
  }
  return {
    train: { ...dataset, labels: dataset.labels.filter((_, index) => !testIndexes.has(index)) },
    test: { ...dataset, labels: dataset.labels.filter((_, index) => testIndexes.has(index)) },
  };
}
