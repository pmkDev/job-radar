import { applicationStatistics, ROLE_PRESETS, THIN_GROUP_SIZE, type Application, type ProfileVariant, type StatisticsGroup } from "@job-radar/core";
import type { Messages } from "../i18n/en.js";

interface ApplicationStatisticsProps {
  applications: readonly Application[];
  messages: Messages;
  /** The role variants of the profile, to name a variant; an id that is not among them is shown as it is. */
  variants: readonly ProfileVariant[];
  /** The day and the no-answer period the rates are judged with: the ones the log shows its statuses with. */
  today: string;
  periodDays: number;
}

type Grouping = keyof Messages["applicationStatistics"]["groupings"];

function GroupTable({ grouping, groups, nameOf, messages }: { grouping: Grouping; groups: readonly StatisticsGroup[]; nameOf: (group: StatisticsGroup) => string; messages: Messages }) {
  const text = messages.applicationStatistics;
  if (groups.length === 0) return null;
  return (
    <section aria-label={text.groupings[grouping]} data-grouping={grouping}>
      <h4>{text.groupings[grouping]}</h4>
      <table class="jobs statistics-table" aria-label={text.groupings[grouping]}>
        <thead>
          <tr>
            <th scope="col">{text.columns.group}</th>
            <th scope="col">{text.columns.applications}</th>
            <th scope="col">{text.columns.answerRate}</th>
            <th scope="col">{text.columns.invitationRate}</th>
            <th scope="col">{text.columns.timeToAnswer}</th>
            <th scope="col">{text.columns.pending}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.key ?? "none"} data-group={group.key ?? "none"} data-thin={group.thin ? "true" : undefined}>
              <th scope="row">
                {nameOf(group)}
                {group.thin && <span class="thin-mark"> ({text.thin})</span>}
              </th>
              <td>{text.count(group.applications)}</td>
              <td data-part="answer-rate">{text.rate(group.answered, group.rated)}</td>
              <td data-part="invitation-rate">{text.rate(group.invited, group.rated)}</td>
              <td data-part="time-to-answer">{group.medianDaysToAnswer === undefined ? text.noTime : text.days(group.medianDaysToAnswer)}</td>
              <td>{text.count(group.pending)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * The statistics of the application log: answer rate, invitation rate and the median time to the first answer per role
 * variant, role preset and source, each rate with the counts behind it and thin groups marked. Pure counting over the
 * log (`applicationStatistics`); no AI.
 */
export function ApplicationStatistics({ applications, messages, variants, today, periodDays }: ApplicationStatisticsProps) {
  const text = messages.applicationStatistics;
  const { byVariant, byRole, bySource } = applicationStatistics(applications, { today, periodDays });
  const none = (name: (key: string) => string) => (group: StatisticsGroup) => (group.key === undefined ? text.none : name(group.key));
  return (
    <section class="application-statistics" aria-label={text.title}>
      <h3>{text.title}</h3>
      <p class="detail-note">{text.intro(periodDays)}</p>
      <p class="detail-note">{text.thinNote(THIN_GROUP_SIZE)}</p>
      <GroupTable grouping="variant" groups={byVariant} messages={messages} nameOf={none((key) => variants.find(({ id }) => id === key)?.label ?? key)} />
      <GroupTable
        grouping="role"
        groups={byRole}
        messages={messages}
        nameOf={none((key) => {
          const preset = ROLE_PRESETS.find(({ id }) => id === key);
          return preset ? messages.roleLabel(preset) : key;
        })}
      />
      <p class="detail-note">{text.roleNote}</p>
      <GroupTable grouping="source" groups={bySource} messages={messages} nameOf={(group) => (group.key === undefined ? text.none : (group.label ?? group.key))} />
    </section>
  );
}
