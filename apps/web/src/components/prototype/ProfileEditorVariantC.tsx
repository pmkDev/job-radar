/**
 * PROTOTYPE variant C, "Fact table × role matrix": every fact is one row of a dense, filterable table; every role variant
 * is a column. A cell says whether the variant builds on the fact (for skills: its weight). A click on a row or a
 * column head opens a drawer with the full form. Primary affordance: scan and tick across the matrix; built for many
 * facts and for comparing directions side by side.
 */
import { useState } from "preact/hooks";
import { FACT_LISTS } from "../../profile-import.js";
import { factDetail, factTitle, LIST_LABELS, SINGULAR, type Editor, type FactList } from "./profile-editor-model.js";
import { FactForm, GoalsForm } from "./PrototypeParts.js";

type Selected = { kind: "fact"; list: FactList; id: string } | { kind: "variant"; id: string } | undefined;

export function VariantC({ editor }: { editor: Editor }) {
  const [filter, setFilter] = useState<FactList | "all">("all");
  const [query, setQuery] = useState("");
  const [onlyUncertain, setOnlyUncertain] = useState(false);
  const [selected, setSelected] = useState<Selected>();
  const variants = editor.profile.variants;
  const rows = FACT_LISTS.filter((list) => filter === "all" || list === filter).flatMap((list) =>
    editor
      .facts(list)
      .filter((fact) => !onlyUncertain || fact.uncertain === true)
      .filter((fact) => query === "" || `${factTitle(list, fact)} ${factDetail(list, fact)}`.toLowerCase().includes(query.toLowerCase()))
      .map((fact) => ({ list, fact })),
  );
  const selectedFact = selected?.kind === "fact" ? editor.facts(selected.list).find((fact) => fact.id === selected.id) : undefined;
  const selectedVariant = selected?.kind === "variant" ? variants.find((variant) => variant.id === selected.id) : undefined;
  const uncertainCount = FACT_LISTS.reduce((sum, list) => sum + editor.facts(list).filter((fact) => fact.uncertain === true).length, 0);

  return (
    <div class="pc" data-drawer={selected !== undefined}>
      <div class="pc-main">
        <div class="pc-toolbar">
          <input type="search" placeholder="Filter facts" value={query} onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)} />
          <select value={filter} aria-label="Kind of fact" onChange={(event) => setFilter((event.currentTarget as HTMLSelectElement).value as FactList | "all")}>
            <option value="all">All kinds</option>
            {FACT_LISTS.map((list) => (
              <option key={list} value={list}>
                {LIST_LABELS[list]}
              </option>
            ))}
          </select>
          <label class="pc-check">
            <input type="checkbox" checked={onlyUncertain} onChange={() => setOnlyUncertain((on) => !on)} />
            Uncertain ({uncertainCount})
          </label>
          <select
            aria-label="Add a fact"
            value=""
            onChange={(event) => {
              const list = (event.currentTarget as HTMLSelectElement).value as FactList;
              if (list) setSelected({ kind: "fact", list, id: editor.addFact(list) });
            }}
          >
            <option value="">+ Add…</option>
            {FACT_LISTS.map((list) => (
              <option key={list} value={list}>
                {SINGULAR[list]}
              </option>
            ))}
          </select>
        </div>
        <table class="pc-table">
          <thead>
            <tr>
              <th>Kind</th>
              <th>Fact</th>
              <th>Detail</th>
              {variants.map((variant) => (
                <th key={variant.id} class="pc-variant-head">
                  <button type="button" class="plain" aria-pressed={selected?.kind === "variant" && selected.id === variant.id} onClick={() => setSelected({ kind: "variant", id: variant.id })}>
                    {variant.label || "(unnamed)"}
                    <small>{variant.factIds.length} facts</small>
                  </button>
                </th>
              ))}
              <th>
                <button type="button" class="plain" disabled={variants.length >= 3} title="Add role variant" onClick={() => setSelected({ kind: "variant", id: editor.addVariant() })}>
                  +
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ list, fact }) => (
              <tr key={fact.id} data-uncertain={fact.uncertain === true} aria-selected={selected?.kind === "fact" && selected.id === fact.id} onClick={() => setSelected({ kind: "fact", list, id: fact.id })}>
                <td class="pc-kind">{SINGULAR[list]}</td>
                <td>
                  {factTitle(list, fact) || <em>(empty)</em>}
                  {fact.uncertain === true && <span class="pe-badge">uncertain</span>}
                </td>
                <td class="pc-muted">{factDetail(list, fact)}</td>
                {variants.map((variant) => {
                  const used = variant.factIds.includes(fact.id);
                  const weight = list === "skills" ? variant.skillWeights.find((entry) => entry.skill === fact["name"])?.weight : undefined;
                  return (
                    <td key={variant.id} class="pc-cell" onClick={(event) => event.stopPropagation()}>
                      {list === "contact" ? (
                        <span class="pc-muted">all</span>
                      ) : (
                        <input type="checkbox" checked={used} aria-label={`${variant.label} uses ${factTitle(list, fact)}`} onChange={() => editor.toggleFactInVariant(variant.id, fact.id)} />
                      )}
                      {list === "skills" && used && (
                        <select
                          class="pc-weight"
                          aria-label="Weight"
                          value={weight === undefined ? "" : String(weight)}
                          onChange={(event) => {
                            const raw = (event.currentTarget as HTMLSelectElement).value;
                            editor.setSkillWeight(variant.id, String(fact["name"]), raw === "" ? undefined : Number(raw));
                          }}
                        >
                          <option value="">–</option>
                          {[1, 2, 3, 4, 5].map((level) => (
                            <option key={level} value={String(level)}>
                              {"●".repeat(level)}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                  );
                })}
                <td />
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p class="setting-hint">No facts match.</p>}
      </div>
      {selected && (
        <aside class="pc-drawer">
          <div class="pc-drawer-head">
            <strong>{selectedFact && selected.kind === "fact" ? `Edit ${SINGULAR[selected.list]}` : selectedVariant ? "Role variant goals" : ""}</strong>
            <button type="button" class="plain" aria-label="Close" onClick={() => setSelected(undefined)}>
              ×
            </button>
          </div>
          {selectedFact && selected.kind === "fact" && (
            <>
              <FactForm editor={editor} list={selected.list} fact={selectedFact} />
              <div class="pc-drawer-actions">
                {selectedFact.uncertain === true && (
                  <button type="button" onClick={() => editor.confirmFact(selected.list, selectedFact.id)}>
                    Confirm
                  </button>
                )}
                <button
                  type="button"
                  class="plain pe-danger"
                  onClick={() => {
                    editor.removeFact(selected.list, selectedFact.id);
                    setSelected(undefined);
                  }}
                >
                  Delete
                </button>
              </div>
            </>
          )}
          {selectedVariant && (
            <>
              <GoalsForm editor={editor} variant={selectedVariant} />
              <button
                type="button"
                class="plain pe-danger"
                onClick={() => {
                  editor.removeVariant(selectedVariant.id);
                  setSelected(undefined);
                }}
              >
                Delete variant
              </button>
            </>
          )}
        </aside>
      )}
    </div>
  );
}
