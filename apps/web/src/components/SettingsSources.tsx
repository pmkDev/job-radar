import type { SourcePlugin, SourceSettings } from "@job-radar/core";
import { useId, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";
import { defaultFreshnessMs, isEnabled, MAX_FRESHNESS_HOURS, type RadarSettings } from "../radar-settings.js";
import { reaches, type Reach } from "../radar.js";
import { noticeOf } from "../source-notices.js";
import { NumberField } from "./NumberField.js";

const HOUR_MS = 3_600_000;

interface SettingsSourcesProps {
  plugins: readonly SourcePlugin[];
  messages: Messages;
  settings: RadarSettings;
  onChange: (change: (current: RadarSettings) => RadarSettings) => void;
  reach: Reach;
}

/** The sources in two groups: boards (the user's companies) and job sites (whole markets), each source with a switch and its limits. */
export function SettingsSources({ plugins, messages, settings, onChange, reach }: SettingsSourcesProps) {
  const text = messages.setup.dialog;
  const [rangeProblem, setRangeProblem] = useState<string | undefined>();
  const setSource = (id: string, name: keyof SourceSettings, value: number | undefined) => {
    setRangeProblem(undefined);
    onChange((current) => {
      const { [id]: previous, ...others } = current.sourceSettings;
      const { [name]: _removed, ...rest } = previous ?? {};
      const next: SourceSettings = value === undefined ? rest : { ...rest, [name]: value };
      return { ...current, sourceSettings: Object.keys(next).length > 0 ? { ...others, [id]: next } : others };
    });
  };
  const setFreshness = (id: string, hours: number | undefined) => {
    setRangeProblem(undefined);
    onChange((current) => {
      const { [id]: _removed, ...others } = current.freshnessHours;
      return { ...current, freshnessHours: hours === undefined ? others : { ...others, [id]: hours } };
    });
  };
  const toggle = (plugin: SourcePlugin) =>
    onChange((current) => {
      const on = new Set(plugins.filter((candidate) => isEnabled(current, candidate)).map(({ id }) => id));
      if (!on.delete(plugin.id)) on.add(plugin.id);
      return { ...current, sources: plugins.map(({ id }) => id).filter((id) => on.has(id)) };
    });
  const groups = [
    { kind: "board", title: text.boardsTitle, hint: text.boardsHint },
    { kind: "aggregator", title: text.sitesTitle, hint: text.sitesHint },
  ] as const;
  return (
    <>
      {rangeProblem !== undefined && (
        <p class="problem" role="alert">
          {rangeProblem}
        </p>
      )}
      {groups.map(({ kind, title, hint }) => {
        const members = plugins.filter((plugin) => plugin.kind === kind);
        if (members.length === 0) return null;
        return (
          <section class="source-group" key={kind} aria-label={title}>
            <h4>{title}</h4>
            <p class="setting-hint">{hint}</p>
            {members.map((plugin) => (
              <SourceRow
                key={plugin.id}
                plugin={plugin}
                messages={messages}
                settings={settings}
                reach={reach}
                onToggle={() => toggle(plugin)}
                onFreshness={(hours) => setFreshness(plugin.id, hours)}
                onSetting={(name, value) => setSource(plugin.id, name, value)}
                onInvalid={(name, min, max) => setRangeProblem(messages.setup.settings.outOfRange(name, min, max))}
              />
            ))}
          </section>
        );
      })}
    </>
  );
}

interface SourceRowProps {
  plugin: SourcePlugin;
  messages: Messages;
  settings: RadarSettings;
  reach: Reach;
  onToggle: () => void;
  onFreshness: (hours: number | undefined) => void;
  onSetting: (name: keyof SourceSettings, value: number | undefined) => void;
  onInvalid: (name: string, min: number, max: number | undefined) => void;
}

function SourceRow({ plugin, messages, settings, reach, onToggle, onFreshness, onSetting, onInvalid }: SourceRowProps) {
  const text = messages.setup.dialog;
  const labels = messages.setup.settings;
  const [adjusting, setAdjusting] = useState(false);
  const titleId = useId();
  const adjustId = useId();
  const own = settings.sourceSettings[plugin.id];
  const limits = plugin.settings;
  const notice = noticeOf(plugin.id);
  const defaultHours = defaultFreshnessMs(plugin) / HOUR_MS;
  const summary = text.limits({
    reloadHours: settings.freshnessHours[plugin.id] ?? defaultHours,
    maxAgeDays: own?.maxAgeDays ?? limits?.maxAgeDays?.default,
    maxPages: own?.maxPages ?? limits?.maxPages?.default,
  });
  const needsKey = plugin.credentials.some(({ required }) => required);
  return (
    <div class="source-row" data-source={plugin.id}>
      <div class="setting-row">
        <div class="setting-text">
          <p class="setting-title" id={titleId}>
            {plugin.label}
            {!plugin.official && <span class="tag">{messages.setup.assistant.unofficial}</span>}
            {!reaches(plugin, reach) && <span class="tag">{text.badgeDesktopOnly}</span>}
            {needsKey && <span class="tag">{text.badgeKeyNeeded}</span>}
          </p>
          {notice && <p class="setting-hint notice">{messages.sourceNotices[notice]}</p>}
          <p class="setting-hint">{summary}</p>
        </div>
        <div class="setting-control">
          <button type="button" class="plain" aria-expanded={adjusting} aria-controls={adjustId} aria-label={text.adjustSource(plugin.label)} onClick={() => setAdjusting((open) => !open)}>
            {text.adjust}
          </button>
          <input type="checkbox" role="switch" class="switch" aria-labelledby={titleId} checked={isEnabled(settings, plugin)} onChange={onToggle} />
        </div>
      </div>
      {adjusting && (
        <div class="adjust" id={adjustId} role="group" aria-labelledby={titleId}>
          <label>
            {labels.freshness}
            <NumberField
              label={`${labels.freshness}: ${plugin.label}`}
              value={settings.freshnessHours[plugin.id]}
              placeholder={labels.defaultValue(defaultHours)}
              min={0}
              max={MAX_FRESHNESS_HOURS}
              onCommit={onFreshness}
              onInvalid={() => onInvalid(labels.freshness, 0, MAX_FRESHNESS_HOURS)}
            />
          </label>
          <label>
            {labels.maxAge}
            <NumberField
              label={`${labels.maxAge}: ${plugin.label}`}
              value={own?.maxAgeDays}
              placeholder={limits?.maxAgeDays?.default === undefined ? "" : labels.defaultValue(limits.maxAgeDays.default)}
              min={0}
              max={limits?.maxAgeDays?.max}
              onCommit={(value) => onSetting("maxAgeDays", value)}
              onInvalid={() => onInvalid(labels.maxAge, 0, limits?.maxAgeDays?.max)}
            />
          </label>
          <label>
            {labels.maxPages}
            <NumberField
              label={`${labels.maxPages}: ${plugin.label}`}
              value={own?.maxPages}
              placeholder={limits?.maxPages?.default === undefined ? "" : labels.defaultValue(limits.maxPages.default)}
              min={1}
              max={limits?.maxPages?.max}
              onCommit={(value) => onSetting("maxPages", value)}
              onInvalid={() => onInvalid(labels.maxPages, 1, limits?.maxPages?.max)}
            />
          </label>
        </div>
      )}
    </div>
  );
}
