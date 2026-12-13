/**
 * The judge calibration records the repository ships, as data: one entry per pinned judge model and judge prompt version,
 * copied from the `calibration` of an eval run with that real judge (`npm run eval -- --task explanation --judge-provider
 * ... --judge-model ...`) and committed in a reviewed pull request. The list is empty: no real judge has been calibrated
 * yet, so the app counts no verdict. Entries look like
 * `{ model: "<pinned model id>", promptVersion: "judge@1", kappa: 0.72, labels: 40, date: "2026-12-14" }`.
 */
export const SHIPPED_JUDGE_CALIBRATIONS: readonly unknown[] = [];
