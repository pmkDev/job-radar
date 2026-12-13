import type { Application } from "./applications.js";
import { applicationDisplayStatus } from "./application-timeline.js";
import { daysBetween } from "./day.js";
import { matchingRoles, ROLE_PRESETS, type RolePreset } from "./roles.js";

/** A group with fewer rated applications than this is marked thin: one more application would move its rates a lot. */
export const THIN_GROUP_SIZE = 5;

/**
 * The numbers behind the rates of one group. The answer rate is `answered` of `rated`, the invitation rate `invited`
 * of `rated`; callers show both counts with every rate.
 */
export interface StatisticsGroup {
  /** The variant id, role preset id or source id; undefined for the explicit "none" group (no variant, no role preset named by the title, no known source). */
  key: string | undefined;
  /** What a source calls itself on its postings; undefined for other groups and for the none group. */
  label: string | undefined;
  /** All applications of the group. */
  applications: number;
  /** Applications without an answer that are not older than the period; they are left out of the rates because an answer may still come. */
  pending: number;
  /** `applications - pending`: the denominator of both rates. */
  rated: number;
  /** Rated applications with any event beyond "applied". "Overdue" ones have an invitation and are answered; "no answer" ones are not. */
  answered: number;
  /** Rated applications with an invitation, an interview or an offer. */
  invited: number;
  /** The median of the days from the application to its first answer, over the answered applications; undefined when there are none. */
  medianDaysToAnswer: number | undefined;
  /** Whether `rated` is below `THIN_GROUP_SIZE`. */
  thin: boolean;
}

/** The groups of each way of looking at the applications: largest first, then by key, the none group last. */
export interface ApplicationStatistics {
  byVariant: StatisticsGroup[];
  /** An application whose title names several role presets is counted in each of them, so these groups can add up to more than the applications. */
  byRole: StatisticsGroup[];
  bySource: StatisticsGroup[];
}

export interface StatisticsOptions {
  /** `YYYY-MM-DD`. */
  today: string;
  /** The no-answer period in days, the same one the log shows "no answer" and "overdue" with. */
  periodDays: number;
  /** The role presets the frozen titles are matched against; the shipped ones by default. */
  rolePresets?: readonly RolePreset[] | undefined;
}

interface Outcome {
  pending: boolean;
  answered: boolean;
  invited: boolean;
  daysToAnswer: number | undefined;
}

/** What happened to one application, judged on `today`. A stored "no-answer" event is not an answer: that state is derived. */
function outcomeOf(application: Application, today: string, periodDays: number): Outcome {
  const answers = application.events.slice(1).filter(({ kind }) => kind !== "no-answer");
  const answered = answers.length > 0;
  // "no-answer" is shown for silence beyond the period; a silent application that is not yet there may still be answered.
  const pending = !answered && applicationDisplayStatus(application, today, periodDays) !== "no-answer";
  const first = answers.reduce<string | undefined>((earliest, { on }) => (earliest === undefined || on < earliest ? on : earliest), undefined);
  return {
    pending,
    answered,
    invited: answers.some(({ kind }) => kind === "invitation" || kind === "interview" || kind === "offer"),
    daysToAnswer: first === undefined ? undefined : daysBetween(application.appliedOn, first),
  };
}

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle] as number;
  return sorted.length % 2 === 1 ? high : ((sorted[middle - 1] as number) + high) / 2;
}

interface Membership {
  key: string | undefined;
  label?: string;
}

/** The groups of the applications, each application in the groups `membershipOf` names (one when it names several of the same key). */
function groupsOf(outcomes: readonly { application: Application; outcome: Outcome }[], membershipOf: (application: Application) => Membership[]): StatisticsGroup[] {
  const members = new Map<string | undefined, { label: string | undefined; outcomes: Outcome[] }>();
  for (const { application, outcome } of outcomes) {
    for (const { key, label } of membershipOf(application)) {
      const entry = members.get(key) ?? { label: undefined, outcomes: [] };
      entry.label ??= label;
      entry.outcomes.push(outcome);
      members.set(key, entry);
    }
  }
  const groups = [...members].map(([key, { label, outcomes: grouped }]): StatisticsGroup => {
    const rated = grouped.filter(({ pending }) => !pending);
    return {
      key,
      label,
      applications: grouped.length,
      pending: grouped.length - rated.length,
      rated: rated.length,
      answered: rated.filter(({ answered }) => answered).length,
      invited: rated.filter(({ invited }) => invited).length,
      medianDaysToAnswer: median(rated.flatMap(({ daysToAnswer }) => (daysToAnswer === undefined ? [] : [daysToAnswer]))),
      thin: rated.length < THIN_GROUP_SIZE,
    };
  });
  const text = (key: string | undefined) => key ?? "";
  return groups.sort((a, b) => Number(a.key === undefined) - Number(b.key === undefined) || b.applications - a.applications || (text(a.key) < text(b.key) ? -1 : text(a.key) > text(b.key) ? 1 : 0));
}

/**
 * Answer rate, invitation rate and time to answer per role variant, role preset (from the frozen title) and source, as
 * counts a caller turns into rates; no AI is involved. Applications younger than the period that nobody answered are
 * pending and left out of the rates, "no answer" counts as unanswered, and "overdue" applications have an invitation and
 * so count as answered (see `applicationDisplayStatus`). Applications without a variant, without a role preset named
 * by the title, or without a known source (an empty source label, as for applications added by hand) fall into a group
 * whose key is undefined. Throws `INVALID_CONFIG` for a period that is not a positive whole number of days.
 */
export function applicationStatistics(applications: readonly Application[], { today, periodDays, rolePresets = ROLE_PRESETS }: StatisticsOptions): ApplicationStatistics {
  const judged = applications.map((application) => ({ application, outcome: outcomeOf(application, today, periodDays) }));
  return {
    byVariant: groupsOf(judged, ({ variantId }) => [{ key: variantId }]),
    byRole: groupsOf(judged, ({ snapshot }) => {
      const roles = matchingRoles(snapshot.title, rolePresets);
      return roles.length === 0 ? [{ key: undefined }] : roles.map((key) => ({ key }));
    }),
    bySource: groupsOf(judged, ({ snapshot }) => (snapshot.source.trim() === "" ? [{ key: undefined }] : [{ key: snapshot.sourceId, label: snapshot.source }])),
  };
}
