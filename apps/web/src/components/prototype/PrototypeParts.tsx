/** PROTOTYPE (throwaway): small inputs the profile editor variants share, and the floating variant switcher. */
import { CONTACT_KINDS, EMPLOYMENT_TYPES, REGIONS, ROLE_PRESETS, SENIORITY_LEVELS, type ProfileVariant } from "@job-radar/core";
import { useEffect } from "preact/hooks";
import { FACT_FIELDS, LEVELS, type Editor, type FactList, type FactRecord } from "./profile-editor-model.js";

/** One input of a fact, bound to the editor. */
export function FactInput({ editor, list, fact, field, compact = false }: { editor: Editor; list: FactList; fact: FactRecord; field: (typeof FACT_FIELDS)[FactList][number]; compact?: boolean }) {
  const value = fact[field.key];
  const set = (raw: unknown) => editor.updateFact(list, fact.id, field.key, raw);
  const common = { "aria-label": field.label, placeholder: compact ? field.label : undefined };
  switch (field.input) {
    case "lines":
      return <textarea {...common} rows={3} value={Array.isArray(value) ? value.join("\n") : ""} onInput={(event) => set((event.currentTarget as HTMLTextAreaElement).value.split("\n"))} />;
    case "number":
      return <input {...common} type="number" value={typeof value === "number" ? value : ""} onInput={(event) => set((event.currentTarget as HTMLInputElement).value === "" ? undefined : Number((event.currentTarget as HTMLInputElement).value))} />;
    case "month":
      return <input {...common} type="month" value={typeof value === "string" ? value : ""} onInput={(event) => set((event.currentTarget as HTMLInputElement).value)} />;
    case "level":
      return (
        <select {...common} value={String(value ?? "")} onChange={(event) => set((event.currentTarget as HTMLSelectElement).value)}>
          {LEVELS.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      );
    case "contact-kind":
      return (
        <select {...common} value={String(value ?? "")} onChange={(event) => set((event.currentTarget as HTMLSelectElement).value)}>
          {CONTACT_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kind}
            </option>
          ))}
        </select>
      );
    default:
      return <input {...common} type="text" value={typeof value === "string" ? value : ""} onInput={(event) => set((event.currentTarget as HTMLInputElement).value)} />;
  }
}

/** All inputs of a fact as labelled fields. */
export function FactForm({ editor, list, fact }: { editor: Editor; list: FactList; fact: FactRecord }) {
  return (
    <div class="pe-form" data-list={list}>
      {FACT_FIELDS[list].map((field) => (
        <label key={field.key} class="pe-field" data-input={field.input}>
          <span>{field.label}</span>
          <FactInput editor={editor} list={list} fact={fact} field={field} />
        </label>
      ))}
    </div>
  );
}

/** Toggle chips for a list of choices. */
export function Chips<T extends string>({ choices, chosen, onToggle, label = (choice: T) => choice }: { choices: readonly T[]; chosen: readonly T[]; onToggle: (choice: T) => void; label?: (choice: T) => string }) {
  return (
    <div class="pe-chips">
      {choices.map((choice) => (
        <button type="button" key={choice} class="pe-chip" aria-pressed={chosen.includes(choice)} onClick={() => onToggle(choice)}>
          {label(choice)}
        </button>
      ))}
    </div>
  );
}

export const toggled = <T,>(list: readonly T[] | undefined, item: T): T[] => ((list ?? []).includes(item) ? (list ?? []).filter((entry) => entry !== item) : [...(list ?? []), item]);

/**
 * The floating bar that switches the variants: arrows and ← → keys, the variant in `?variant=` so that a reload and a
 * shared link keep it. Shown only by the development server.
 */
export function PrototypeSwitcher({ variants, current, onChange, edits, onShowState }: { variants: readonly { key: string; name: string }[]; current: string; onChange: (key: string) => void; edits: number; onShowState: () => void }) {
  const index = Math.max(0, variants.findIndex((variant) => variant.key === current));
  const go = (step: number) => {
    const next = variants[(index + step + variants.length) % variants.length];
    if (!next) return;
    const url = new URL(window.location.href);
    url.searchParams.set("variant", next.key);
    window.history.replaceState(null, "", url);
    onChange(next.key);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("input, textarea, select, [contenteditable]") !== null)) return;
      if (event.key === "ArrowLeft") go(-1);
      if (event.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const variant = variants[index];
  return (
    <div class="pe-switcher" role="toolbar" aria-label="Prototype variants">
      <button type="button" aria-label="Previous variant" onClick={() => go(-1)}>
        ←
      </button>
      <span>
        <strong>{variant?.key}</strong> {variant?.name}
        <small> · prototype, {edits} unsaved edits</small>
      </span>
      <button type="button" onClick={onShowState}>
        State
      </button>
      <button type="button" aria-label="Next variant" onClick={() => go(1)}>
        →
      </button>
    </div>
  );
}

/** The goals of one role variant as a plain form. */
export function GoalsForm({ editor, variant }: { editor: Editor; variant: ProfileVariant }) {
  const update = (change: (variant: ProfileVariant) => ProfileVariant) => editor.updateVariant(variant.id, change);
  const conditions = variant.conditions;
  const salary = conditions.minimumSalary;
  return (
    <div class="pe-goals">
      <label class="pe-field">
        <span>Name</span>
        <input type="text" value={variant.label} onInput={(event) => update((current) => ({ ...current, label: (event.currentTarget as HTMLInputElement).value }))} />
      </label>
      <label class="pe-field">
        <span>Target role</span>
        <input type="text" value={variant.targetRole} onInput={(event) => update((current) => ({ ...current, targetRole: (event.currentTarget as HTMLInputElement).value }))} />
      </label>
      <div class="pe-field pe-wide">
        <span>Role presets</span>
        <Chips choices={ROLE_PRESETS.map((preset) => preset.id)} chosen={variant.rolePresets} label={(id) => ROLE_PRESETS.find((preset) => preset.id === id)?.label ?? id} onToggle={(id) => update((current) => ({ ...current, rolePresets: toggled(current.rolePresets, id) }))} />
      </div>
      <div class="pe-field pe-wide">
        <span>Seniority</span>
        <Chips choices={SENIORITY_LEVELS} chosen={variant.seniority ?? []} onToggle={(level) => update((current) => ({ ...current, seniority: toggled(current.seniority, level) }))} />
      </div>
      <div class="pe-field pe-wide">
        <span>Work model</span>
        <Chips choices={["remote", "hybrid", "on-site"] as const} chosen={conditions.workModels ?? []} onToggle={(model) => update((current) => ({ ...current, conditions: { ...current.conditions, workModels: toggled(current.conditions.workModels, model) } }))} />
      </div>
      <div class="pe-field pe-wide">
        <span>Regions</span>
        <Chips choices={REGIONS.map((region) => region.id)} chosen={conditions.regions ?? []} label={(id) => REGIONS.find((region) => region.id === id)?.label ?? id} onToggle={(id) => update((current) => ({ ...current, conditions: { ...current.conditions, regions: toggled(current.conditions.regions, id) } }))} />
      </div>
      <div class="pe-field pe-wide">
        <span>Employment</span>
        <Chips choices={EMPLOYMENT_TYPES} chosen={conditions.employmentTypes ?? []} onToggle={(type) => update((current) => ({ ...current, conditions: { ...current.conditions, employmentTypes: toggled(current.conditions.employmentTypes, type) } }))} />
      </div>
      <label class="pe-field">
        <span>Minimum salary (EUR / year)</span>
        <input
          type="number"
          value={salary?.amount ?? ""}
          onInput={(event) => {
            const raw = (event.currentTarget as HTMLInputElement).value;
            update((current) => {
              const { minimumSalary: _old, ...rest } = current.conditions;
              return { ...current, conditions: raw === "" ? rest : { ...rest, minimumSalary: { amount: Number(raw), currency: "EUR", period: "year" } } };
            });
          }}
        />
      </label>
      <label class="pe-field">
        <span>Languages of work</span>
        <input type="text" placeholder="de, en" value={(conditions.languagesOfWork ?? []).join(", ")} onInput={(event) => update((current) => ({ ...current, conditions: { ...current.conditions, languagesOfWork: (event.currentTarget as HTMLInputElement).value.split(",").map((code) => code.trim()).filter(Boolean) } }))} />
      </label>
    </div>
  );
}
