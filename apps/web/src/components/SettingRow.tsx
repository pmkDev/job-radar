import type { ComponentChildren } from "preact";

interface SettingRowProps {
  /** The id of the title, for a control that is named by it (`aria-labelledby`). */
  id?: string;
  title: ComponentChildren;
  hint?: ComponentChildren;
  /** What sits under the hint, in the text column: badges, a notice. */
  detail?: ComponentChildren;
  /** The control, on the right. */
  children: ComponentChildren;
}

/** One setting: a title and a short hint on the left, its control on the right. */
export function SettingRow({ id, title, hint, detail, children }: SettingRowProps) {
  return (
    <div class="setting-row">
      <div class="setting-text">
        <p class="setting-title" id={id}>
          {title}
        </p>
        {hint !== undefined && <p class="setting-hint">{hint}</p>}
        {detail}
      </div>
      <div class="setting-control">{children}</div>
    </div>
  );
}
