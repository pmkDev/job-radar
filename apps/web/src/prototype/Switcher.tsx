/* PROTOTYPE (throwaway): the floating bar that switches layout (?variant=) and colour theme (?theme=). Dev builds only. */
import { useEffect } from "preact/hooks";
import { DEFAULT_VARIANT, DETAIL_DESIGNS, Icon, THEMES, useParam, useSystemDark, useThemeChoice, VARIANTS, writeParam } from "./parts.js";

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.closest("input, textarea, select, [contenteditable]") !== null);
}

export function PrototypeSwitcher() {
  const variant = useParam("variant", DEFAULT_VARIANT);
  // ?theme= tries a theme out; without it the choice from the settings applies.
  const theme = useParam("theme", "");
  const choice = useThemeChoice();
  const systemDark = useSystemDark();
  const applied = theme !== "" ? theme : choice === "system" ? (systemDark ? "dark" : "light") : choice;
  const detail = useParam("detail", "panel");
  const index = Math.max(0, VARIANTS.findIndex(({ key }) => key === variant));
  const current = VARIANTS[index] ?? VARIANTS[0];
  const step = (by: number) => writeParam("variant", VARIANTS[(index + by + VARIANTS.length) % VARIANTS.length]?.key ?? "A");
  const themeIndex = Math.max(0, THEMES.findIndex(([key]) => key === theme));
  const stepTheme = (by: number) => writeParam("theme", THEMES[(themeIndex + by + THEMES.length) % THEMES.length]?.[0] ?? "light");

  useEffect(() => {
    document.documentElement.dataset["theme"] = applied;
  }, [applied]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowLeft") step(-1);
      else if (event.key === "ArrowRight") step(1);
      else if (event.key === "T") stepTheme(-1);
      else if (event.key === "t") stepTheme(1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return (
    <div class="proto-switcher" role="toolbar" aria-label="Prototyp">
      <button type="button" onClick={() => step(-1)} aria-label="Vorherige Variante">
        ‹
      </button>
      <span class="proto-label">
        <b>{current.key}</b> {current.name}
      </span>
      <button type="button" onClick={() => step(1)} aria-label="Nächste Variante">
        ›
      </button>
      {current.key === "B" && (
        <>
          <span class="proto-sep" />
          <select value={detail} aria-label="Detailansicht" title="Detailansicht (Klick auf einen Job)" onChange={(event) => writeParam("detail", event.currentTarget.value)}>
            {DETAIL_DESIGNS.map(({ key, name }) => (
              <option value={key} key={key}>
                Detail: {name}
              </option>
            ))}
          </select>
        </>
      )}
      <span class="proto-sep" />
      <span class="proto-swatch" />
      <select value={theme} aria-label="Farbschema" onChange={(event) => writeParam("theme", event.currentTarget.value)}>
        <option value="">Aus Einstellungen ({applied})</option>
        {THEMES.map(([key, name]) => (
          <option value={key} key={key}>
            {name}
          </option>
        ))}
      </select>
      <span class="proto-hint" title="← → Layout, t / T Farbschema">
        <Icon name="layers" size={14} />
      </span>
    </div>
  );
}
