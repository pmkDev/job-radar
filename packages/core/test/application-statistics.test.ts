import { describe, expect, it } from "vitest";
import { applicationFor, applicationStatistics, parseApplication, THIN_GROUP_SIZE, withEventAdded, type Application, type ApplicationEventKind, type ApplicationStatistics, type StatisticsGroup } from "@job-radar/core";

interface Invented {
  id: string;
  title: string;
  appliedOn: string;
  variantId?: string;
  sourceId?: string;
  source?: string;
  events?: [ApplicationEventKind, string][];
}

const made = ({ id, title, appliedOn, variantId, sourceId = "fakeboard", source = "Fake Board", events = [] }: Invented): Application =>
  events.reduce(
    (current, [kind, on]) => withEventAdded(current, { kind, on }),
    applicationFor({ snapshot: { id, sourceId, source, company: `Company ${id}`, title, locations: [], workModel: "unknown", remote: false }, text: "Text.", appliedOn, ...(variantId === undefined ? {} : { variantId }) }),
  );

const TODAY = "2026-12-20";
const PERIOD = 30;

/** An invented history that has every case the ticket names: answered, rejected, silent, pending, overdue, the period boundary, no variant and no source. */
const history: Application[] = [
  // Backend, variant "cv-backend": answered after 2 days, invited.
  made({ id: "a1", title: "Backend Engineer", appliedOn: "2026-10-01", variantId: "cv-backend", events: [["acknowledged", "2026-10-03"], ["invitation", "2026-10-10"], ["interview", "2026-10-20"]] }),
  // Rejected after 10 days: answered, not invited.
  made({ id: "a2", title: "Backend Developer", appliedOn: "2026-10-05", variantId: "cv-backend", events: [["rejection", "2026-10-15"]] }),
  // 71 days of silence: "no answer", counts as unanswered.
  made({ id: "a3", title: "Backend Engineer", appliedOn: "2026-10-10", variantId: "cv-backend" }),
  // 10 days old and silent: pending.
  made({ id: "a4", title: "Platform Engineer", appliedOn: "2026-12-10", variantId: "cv-platform", sourceId: "otherboard", source: "Other Board" }),
  // Invited after 10 days, silent since: "overdue", which has an invitation and so counts as answered.
  made({ id: "a5", title: "Platform Engineer", appliedOn: "2026-10-15", variantId: "cv-platform", sourceId: "otherboard", source: "Other Board", events: [["invitation", "2026-10-25"]] }),
  // Added by hand: no variant, no source, a title of no role preset. Answered after 4 days, rejected.
  made({ id: "a6", title: "Gardener", appliedOn: "2026-11-01", sourceId: "backfill", source: "", events: [["acknowledged", "2026-11-05"], ["rejection", "2026-11-20"]] }),
  // Exactly 30 days of silence: not yet older than the period, so pending.
  made({ id: "a7", title: "Platform Engineer", appliedOn: "2026-11-20", sourceId: "otherboard", source: "Other Board" }),
];

const statistics = (applications: readonly Application[] = history, periodDays = PERIOD) => applicationStatistics(applications, { today: TODAY, periodDays });
const group = (groups: readonly StatisticsGroup[], key: string | undefined) => {
  const found = groups.find((candidate) => candidate.key === key);
  if (!found) throw new Error(`no group ${String(key)}`);
  return found;
};
/** The counts of a group without its label, for comparing whole groups. */
const counts = ({ applications, pending, rated, answered, invited, medianDaysToAnswer, thin }: StatisticsGroup) => ({ applications, pending, rated, answered, invited, medianDaysToAnswer, thin });

describe("application statistics per variant", () => {
  const { byVariant } = statistics();

  it("counts answers, invitations and the median days to the first answer, leaving pending applications out of the rates", () => {
    expect(counts(group(byVariant, "cv-backend"))).toEqual({ applications: 3, pending: 0, rated: 3, answered: 2, invited: 1, medianDaysToAnswer: 6, thin: true });
    // a4 is pending; a5 is overdue and counts as answered and invited.
    expect(counts(group(byVariant, "cv-platform"))).toEqual({ applications: 2, pending: 1, rated: 1, answered: 1, invited: 1, medianDaysToAnswer: 10, thin: true });
  });

  it("puts applications without a variant into an explicit none group, listed last", () => {
    expect(counts(group(byVariant, undefined))).toEqual({ applications: 2, pending: 1, rated: 1, answered: 1, invited: 0, medianDaysToAnswer: 4, thin: true });
    expect(byVariant.map(({ key }) => key)).toEqual(["cv-backend", "cv-platform", undefined]);
  });
});

describe("application statistics per role preset", () => {
  it("groups by the role preset the frozen title names, and a title of no preset goes to none", () => {
    const { byRole } = statistics();
    expect(counts(group(byRole, "backend"))).toEqual({ applications: 3, pending: 0, rated: 3, answered: 2, invited: 1, medianDaysToAnswer: 6, thin: true });
    expect(counts(group(byRole, "platform-devops"))).toEqual({ applications: 3, pending: 2, rated: 1, answered: 1, invited: 1, medianDaysToAnswer: 10, thin: true });
    expect(counts(group(byRole, undefined))).toEqual({ applications: 1, pending: 0, rated: 1, answered: 1, invited: 0, medianDaysToAnswer: 4, thin: true });
  });

  it("counts a title that names several roles in each of them", () => {
    const both = made({ id: "b1", title: "Fullstack Backend Engineer", appliedOn: "2026-10-01", events: [["acknowledged", "2026-10-02"]] });
    const { byRole } = statistics([both]);
    expect(byRole.map(({ key }) => key).sort()).toEqual(["backend", "fullstack"]);
    expect(group(byRole, "backend").answered).toBe(1);
    expect(group(byRole, "fullstack").answered).toBe(1);
  });

  it("uses the presets it is given", () => {
    const custom = [{ id: "gardening", label: "Gardening", titlePatterns: ["gardener"], searchTerms: ["gardener"] }];
    const { byRole } = applicationStatistics(history, { today: TODAY, periodDays: PERIOD, rolePresets: custom });
    expect(group(byRole, "gardening").applications).toBe(1);
    expect(group(byRole, undefined).applications).toBe(6);
  });
});

describe("application statistics per source", () => {
  const { bySource } = statistics();

  it("groups by source and names the group with the label the postings carried", () => {
    expect(group(bySource, "fakeboard").label).toBe("Fake Board");
    expect(counts(group(bySource, "fakeboard"))).toEqual({ applications: 3, pending: 0, rated: 3, answered: 2, invited: 1, medianDaysToAnswer: 6, thin: true });
    expect(counts(group(bySource, "otherboard"))).toEqual({ applications: 3, pending: 2, rated: 1, answered: 1, invited: 1, medianDaysToAnswer: 10, thin: true });
  });

  it("puts an application without a known source into the none group", () => {
    expect(counts(group(bySource, undefined))).toEqual({ applications: 1, pending: 0, rated: 1, answered: 1, invited: 0, medianDaysToAnswer: 4, thin: true });
    expect(bySource.at(-1)?.key).toBeUndefined();
  });
});

describe("what counts as pending, unanswered and answered", () => {
  const only = (application: Application, periodDays = PERIOD): StatisticsGroup => {
    const [first] = statistics([application], periodDays).byVariant;
    if (!first) throw new Error("no group");
    return first;
  };

  it("leaves an application younger than the period without an answer out of the rates, and counts an older one as unanswered", () => {
    expect(counts(only(made({ id: "p", title: "X", appliedOn: "2026-11-20" })))).toMatchObject({ pending: 1, rated: 0, answered: 0 });
    expect(counts(only(made({ id: "p", title: "X", appliedOn: "2026-11-19" })))).toMatchObject({ pending: 0, rated: 1, answered: 0 });
  });

  it("follows the period: a longer period makes the same silent application pending", () => {
    const silent = made({ id: "p", title: "X", appliedOn: "2026-11-01" });
    expect(only(silent, 30).rated).toBe(1);
    expect(only(silent, 60).pending).toBe(1);
  });

  it("counts any event beyond applied as an answer, however old the application is", () => {
    const old = made({ id: "o", title: "X", appliedOn: "2026-01-01", events: [["acknowledged", "2026-01-02"]] });
    expect(counts(only(old))).toMatchObject({ answered: 1, rated: 1, invited: 0, medianDaysToAnswer: 1 });
  });

  it("counts an interview or an offer as an invitation even when no invitation was logged", () => {
    const interviewed = made({ id: "i", title: "X", appliedOn: "2026-11-01", events: [["interview", "2026-11-08"]] });
    const offered = made({ id: "f", title: "X", appliedOn: "2026-11-01", events: [["offer", "2026-11-30"]] });
    expect(only(interviewed).invited).toBe(1);
    expect(only(offered).invited).toBe(1);
  });

  it("takes the first answer for the time, not the last", () => {
    const answered = made({ id: "t", title: "X", appliedOn: "2026-11-01", events: [["rejection", "2026-11-20"], ["acknowledged", "2026-11-03"]] });
    expect(only(answered).medianDaysToAnswer).toBe(2);
  });

  it("counts an answer on the day of the application as 0 days", () => {
    expect(only(made({ id: "t", title: "X", appliedOn: "2026-11-01", events: [["acknowledged", "2026-11-01"]] })).medianDaysToAnswer).toBe(0);
  });

  it("does not treat a stored no-answer event as an answer", () => {
    const stored = parseApplication({ ...made({ id: "n", title: "X", appliedOn: "2026-10-01" }), events: [{ kind: "applied", on: "2026-10-01" }, { kind: "no-answer", on: "2026-11-01" }] });
    expect(counts(only(stored))).toMatchObject({ answered: 0, rated: 1, medianDaysToAnswer: undefined });
  });

  it("takes the middle of the two middle values as the median of an even number of times", () => {
    const answeredAfter = (days: number, id: string) => made({ id, title: "X", appliedOn: "2026-11-01", events: [["acknowledged", `2026-11-${String(1 + days).padStart(2, "0")}`]] });
    const result = statistics([answeredAfter(1, "m1"), answeredAfter(2, "m2"), answeredAfter(4, "m3"), answeredAfter(9, "m4")]);
    expect(result.byVariant[0]?.medianDaysToAnswer).toBe(3);
  });

  it("gives no median when nothing was answered", () => {
    expect(only(made({ id: "p", title: "X", appliedOn: "2026-10-01" })).medianDaysToAnswer).toBeUndefined();
  });
});

describe("thin groups", () => {
  const silent = (count: number) => Array.from({ length: count }, (_, index) => made({ id: `s${index}`, title: "X", appliedOn: "2026-10-01" }));

  it("marks a group as thin below the minimum number of rated applications and not at it", () => {
    expect(THIN_GROUP_SIZE).toBe(5);
    expect(statistics(silent(THIN_GROUP_SIZE - 1)).byVariant[0]?.thin).toBe(true);
    expect(statistics(silent(THIN_GROUP_SIZE)).byVariant[0]?.thin).toBe(false);
  });

  it("does not count pending applications towards the minimum", () => {
    const pending = Array.from({ length: 4 }, (_, index) => made({ id: `p${index}`, title: "X", appliedOn: "2026-12-15" }));
    expect(statistics([...silent(2), ...pending]).byVariant[0]).toMatchObject({ applications: 6, rated: 2, thin: true });
  });
});

describe("the shape of the result", () => {
  it("is empty for no applications", () => {
    const empty: ApplicationStatistics = statistics([]);
    expect(empty).toEqual({ byVariant: [], byRole: [], bySource: [] });
  });

  it("orders groups by the number of applications, then by key, with none last", () => {
    const apps = [made({ id: "1", title: "X", appliedOn: "2026-10-01", variantId: "b" }), made({ id: "2", title: "X", appliedOn: "2026-10-01", variantId: "a" }), made({ id: "3", title: "X", appliedOn: "2026-10-01" }), made({ id: "4", title: "X", appliedOn: "2026-10-01" }), made({ id: "5", title: "X", appliedOn: "2026-10-01", variantId: "c" }), made({ id: "6", title: "X", appliedOn: "2026-10-01", variantId: "c" })];
    expect(statistics(apps).byVariant.map(({ key }) => key)).toEqual(["c", "a", "b", undefined]);
  });

  it("rejects a period that is not a positive whole number", () => {
    expect(() => statistics(history, 0)).toThrow(/no-answer period/);
  });
});
