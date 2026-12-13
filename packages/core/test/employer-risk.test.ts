import { describe, expect, it } from "vitest";
import {
  assessRisk,
  growthSignal,
  JobRadarError,
  openPositionTrend,
  parseRiskWeights,
  RISK_PENALTY_CAP,
  RISK_PENALTY_KEYS,
  RISK_SIGNAL_IDS,
  RISK_WEIGHTS,
  SIZE_CLASSES,
  type RiskSignal,
  type RiskSource,
} from "@job-radar/core";

const source: RiskSource = { kind: "open-positions", open: 4, earlier: 9, daysEarlier: 28 };
const shrinking: RiskSignal = { id: "growth", finding: "shrinking", source };
const sized = (finding: (typeof SIZE_CLASSES)[number]): RiskSignal => ({ id: "size", finding, source });

/** One penalty of every kind, so that the worked examples can reach the cap. */
const everything: RiskSignal[] = [
  shrinking,
  { id: "funding", finding: "strained", source },
  { id: "legal", finding: "employees", source },
  { id: "layoffs", finding: "recent", source },
  { id: "rating", finding: "low", source },
];

describe("the weight table", () => {
  it("is valid data, as the role presets are", () => {
    expect(() => parseRiskWeights(RISK_WEIGHTS)).not.toThrow();
    expect(RISK_WEIGHTS.map(({ size }) => size)).toEqual([...SIZE_CLASSES, "unknown"]);
  });

  it("weighs a signal less the larger the company, and every weight within the cap", () => {
    for (const key of RISK_PENALTY_KEYS) {
      const weights = SIZE_CLASSES.map((size) => RISK_WEIGHTS.find((row) => row.size === size)!.weights[key]);
      expect([...weights].sort((a, b) => b - a)).toEqual(weights);
      for (const weight of weights) expect(weight).toBeLessThanOrEqual(RISK_PENALTY_CAP);
    }
  });

  it("uses the weights of the class 50 to 250 while the size is unknown", () => {
    expect(RISK_WEIGHTS.find((row) => row.size === "unknown")!.weights).toEqual(RISK_WEIGHTS.find((row) => row.size === "50-250")!.weights);
  });

  const row = (size: string, weights: Record<string, number>) => ({ size, weights });
  const good = () => Object.fromEntries(RISK_PENALTY_KEYS.map((key) => [key, 5]));
  const table = (rows: unknown) => parseRiskWeights(rows);

  it("rejects a table that misses a row, repeats one, or differs for an unknown size", () => {
    const rows = [...SIZE_CLASSES, "unknown"].map((size) => row(size, good()));
    expect(() => table(rows)).not.toThrow();
    expect(() => table(rows.slice(1))).toThrow(JobRadarError);
    expect(() => table([...rows, rows[0]])).toThrow(/twice|second/);
    expect(() => table(rows.map((item) => (item.size === "unknown" ? row("unknown", { ...good(), "growth.shrinking": 6 }) : item)))).toThrow(/unknown/);
  });

  it("rejects a weight that is not a whole number from 0 to the cap, a missing key or an unknown key", () => {
    const rows = (weights: Record<string, number>) => [...SIZE_CLASSES, "unknown"].map((size) => row(size, weights));
    expect(() => table(rows({ ...good(), "growth.shrinking": 31 }))).toThrow(/growth.shrinking/);
    expect(() => table(rows({ ...good(), "growth.shrinking": -1 }))).toThrow(/growth.shrinking/);
    expect(() => table(rows({ ...good(), "growth.shrinking": 2.5 }))).toThrow(/growth.shrinking/);
    expect(() => table(rows({ ...good(), "invented.finding": 1 }))).toThrow(/invented.finding/);
    const { "rating.low": _removed, ...partial } = good();
    expect(() => table(rows(partial))).toThrow(/rating.low/);
    expect(() => table("not a table")).toThrow(JobRadarError);
  });
});

describe("the risk penalty and the total score", () => {
  it.each([
    ["under-50", 12, 70],
    ["50-250", 10, 72],
    ["250-1000", 8, 74],
    ["over-1000", 5, 76],
  ] as const)("a shrinking board at a company of class %s costs %i points: fit 80 gives a total of %i", (size, penalty, total) => {
    const result = assessRisk(80, [sized(size), shrinking]);
    expect(result.sizeClass).toBe(size);
    expect(result.sizeAssumed).toBe(false);
    expect(result.penalty).toBe(penalty);
    expect(result.total).toBe(total);
  });

  it("assumes the class 50 to 250 and says so when the size is unknown", () => {
    const result = assessRisk(80, [shrinking]);
    expect(result).toMatchObject({ fit: 80, penalty: 10, total: 72, sizeClass: "50-250", sizeAssumed: true });
  });

  it("adds the penalties of several signals", () => {
    const result = assessRisk(100, [sized("over-1000"), shrinking, { id: "layoffs", finding: "recent", source }]);
    expect(result.penalty).toBe(10);
    expect(result.total).toBe(90);
  });

  it("never exceeds the cap, whatever the signals and the class", () => {
    for (const row of RISK_WEIGHTS) {
      const size = row.size === "unknown" ? [] : [sized(row.size)];
      const result = assessRisk(100, [...size, ...everything]);
      expect(result.penalty).toBeLessThanOrEqual(RISK_PENALTY_CAP);
      expect(result.total).toBeGreaterThanOrEqual(70);
    }
    const tiny = assessRisk(100, [sized("under-50"), ...everything]);
    expect(tiny).toMatchObject({ penalty: 30, total: 70, capped: true });
  });

  it("adds no penalty for an unknown signal but counts it", () => {
    const result = assessRisk(64, []);
    expect(result).toMatchObject({ fit: 64, penalty: 0, total: 64, unknown: RISK_SIGNAL_IDS.length, capped: false });
    expect(result.signals.map(({ id, state }) => [id, state])).toEqual(RISK_SIGNAL_IDS.map((id) => [id, "unknown"]));
  });

  it("counts a known signal that carries no risk as known and adds nothing", () => {
    const result = assessRisk(64, [{ id: "growth", finding: "growing", source }]);
    expect(result).toMatchObject({ penalty: 0, total: 64, unknown: RISK_SIGNAL_IDS.length - 1 });
    expect(result.signals.find(({ id }) => id === "growth")).toMatchObject({ state: "known", finding: "growing", penalty: 0, source });
  });

  it("counts the size as a known signal that carries no penalty of its own", () => {
    const result = assessRisk(64, [sized("under-50")]);
    expect(result).toMatchObject({ penalty: 0, total: 64, unknown: RISK_SIGNAL_IDS.length - 1 });
  });

  it("rounds the total to a whole number", () => {
    expect(assessRisk(75, [shrinking]).total).toBe(68);
    expect(assessRisk(0, [shrinking]).total).toBe(0);
  });

  it("rejects a fit outside 0 to 100 and a signal given twice", () => {
    expect(() => assessRisk(101, [])).toThrow(JobRadarError);
    expect(() => assessRisk(-1, [])).toThrow(JobRadarError);
    expect(() => assessRisk(Number.NaN, [])).toThrow(JobRadarError);
    expect(() => assessRisk(50, [shrinking, shrinking])).toThrow(JobRadarError);
  });

  it("uses a table it is given", () => {
    const heavy = RISK_WEIGHTS.map((row) => ({ size: row.size, weights: { ...row.weights, "growth.shrinking": 20 } }));
    expect(assessRisk(100, [shrinking], heavy).penalty).toBe(20);
  });
});

describe("an edited weight table", () => {
  const filled = (points: number) => RISK_WEIGHTS.map((row) => ({ size: row.size, weights: Object.fromEntries(RISK_PENALTY_KEYS.map((key) => [key, points])) }));
  const everyDispute: RiskSignal[] = (["customers", "employees", "competitors", "authorities"] as const).map((finding) => ({ id: "legal", finding, source }));

  it("never takes more than the cap off the fit, even with every weight at the highest value the table accepts", () => {
    const extreme = parseRiskWeights(filled(RISK_PENALTY_CAP));
    for (const row of extreme) {
      const size = row.size === "unknown" ? [] : [sized(row.size)];
      const result = assessRisk(100, [...size, ...everything.filter(({ id }) => id !== "legal"), ...everyDispute], extreme);
      expect(result).toMatchObject({ penalty: RISK_PENALTY_CAP, total: 70, capped: true });
    }
  });

  it("changes penalty and total of the same signals when one weight changes, and not when another size class does", () => {
    const signals: RiskSignal[] = [sized("50-250"), shrinking, { id: "funding", finding: "strained", source }];
    const edited = parseRiskWeights(RISK_WEIGHTS.map((row) => (row.size === "50-250" || row.size === "unknown" ? { size: row.size, weights: { ...row.weights, "funding.strained": 0 } } : row)));
    expect(assessRisk(80, signals)).toMatchObject({ penalty: 22, total: 62 });
    expect(assessRisk(80, signals, edited)).toMatchObject({ penalty: 10, total: 72 });
    expect(assessRisk(80, [sized("over-1000"), shrinking], edited)).toEqual(assessRisk(80, [sized("over-1000"), shrinking]));
  });

  it("rejects a weight above the cap, below zero or that is no number, so that no table can raise the cap", () => {
    for (const bad of [RISK_PENALTY_CAP + 1, 1000, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "12"]) {
      expect(() => parseRiskWeights(filled(RISK_PENALTY_CAP).map((row, index) => (index === 0 ? { ...row, weights: { ...row.weights, "rating.low": bad } } : row)))).toThrow(JobRadarError);
    }
  });
});

describe("the growth signal", () => {
  const history = (counts: number[]) => counts.map((open, index) => ({ day: `2026-11-${String(1 + index * 8).padStart(2, "0")}`, open }));
  const today = "2026-11-30";

  it("is a shrinking finding for a shrinking trend and lowers the total", () => {
    const signal = growthSignal(openPositionTrend(history([12, 9, 6, 3]), today));
    expect(signal).toMatchObject({ id: "growth", finding: "shrinking", source: { kind: "open-positions", open: 3, earlier: 12 } });
    expect(assessRisk(80, signal ? [signal] : []).total).toBeLessThan(80);
  });

  it("is a known finding without penalty for a growing or stable trend", () => {
    expect(growthSignal(openPositionTrend(history([3, 6, 9, 12]), today))?.finding).toBe("growing");
    expect(growthSignal(openPositionTrend(history([6, 6, 6, 6]), today))?.finding).toBe("stable");
  });

  it("is missing for a history that is too short or absent, so that the total equals the fit", () => {
    const signal = growthSignal(openPositionTrend([], today));
    expect(signal).toBeUndefined();
    expect(assessRisk(80, signal ? [signal] : []).total).toBe(80);
  });
});
