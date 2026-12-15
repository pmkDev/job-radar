/**
 * PROTOTYPE variant A, "Form sections": one long form. Each kind of fact is a collapsible section with a compact row per
 * fact that opens into its fields in place; the role variants are sections of the same form below. The primary
 * affordance is "open a row and type". Familiar, everything in one scroll, nothing hidden behind a mode.
 */
import { useState } from "preact/hooks";
import { FACT_LISTS } from "../../profile-import.js";
import { factDetail, factTitle, LIST_LABELS, SINGULAR, type Editor, type FactList } from "./profile-editor-model.js";
import { FactForm, GoalsForm } from "./PrototypeParts.js";

export function VariantA({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState<string | undefined>();
  const toggle = (id: string) => setOpen((current) => (current === id ? undefined : id));
  const add = (list: FactList) => setOpen(editor.addFact(list));
  const uncertain = FACT_LISTS.reduce((sum, list) => sum + editor.facts(list).filter((fact) => fact.uncertain === true).length, 0);
  return (
    <div class="pa">
      {uncertain > 0 && <p class="pa-hint">{uncertain} facts are marked uncertain. Open them to check and confirm.</p>}
      {FACT_LISTS.map((list) => {
        const facts = editor.facts(list);
        return (
          <details class="pa-section" key={list} open={list === "positions" || list === "skills"}>
            <summary>
              <span>{LIST_LABELS[list]}</span>
              <span class="pa-count">{facts.length}</span>
            </summary>
            <ul class="pa-rows">
              {facts.map((fact) => (
                <li key={fact.id} class="pa-row" data-open={open === fact.id} data-uncertain={fact.uncertain === true}>
                  <button type="button" class="pa-row-head" aria-expanded={open === fact.id} onClick={() => toggle(fact.id)}>
                    <span class="pa-title">{factTitle(list, fact) || <em>(empty)</em>}</span>
                    <span class="pa-detail">{factDetail(list, fact)}</span>
                    {fact.uncertain === true && <span class="pe-badge">uncertain</span>}
                    <span aria-hidden="true">{open === fact.id ? "▴" : "▾"}</span>
                  </button>
                  {open === fact.id && (
                    <div class="pa-row-body">
                      <FactForm editor={editor} list={list} fact={fact} />
                      <div class="pa-row-actions">
                        {fact.uncertain === true && (
                          <button type="button" onClick={() => editor.confirmFact(list, fact.id)}>
                            Confirm
                          </button>
                        )}
                        <button type="button" class="plain" onClick={() => setOpen(undefined)}>
                          Done
                        </button>
                        <button type="button" class="plain pe-danger" onClick={() => editor.removeFact(list, fact.id)}>
                          Delete {SINGULAR[list]}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <button type="button" class="plain pa-add" onClick={() => add(list)}>
              + Add {SINGULAR[list]}
            </button>
          </details>
        );
      })}
      <h4 class="pa-heading">Role variants</h4>
      <p class="setting-hint">Each variant is a search direction: goals only, built on facts of the profile above.</p>
      {editor.profile.variants.map((variant) => (
        <details class="pa-section" key={variant.id}>
          <summary>
            <span>{variant.label || "(unnamed)"}</span>
            <span class="pa-detail">{variant.targetRole}</span>
          </summary>
          <GoalsForm editor={editor} variant={variant} />
          <div class="pe-field">
            <span>Builds on {variant.factIds.length} facts</span>
            <div class="pa-factpick">
              {FACT_LISTS.filter((list) => list !== "contact").map((list) => (
                <fieldset key={list}>
                  <legend>{LIST_LABELS[list]}</legend>
                  {editor.facts(list).map((fact) => (
                    <label key={fact.id}>
                      <input type="checkbox" checked={variant.factIds.includes(fact.id)} onChange={() => editor.toggleFactInVariant(variant.id, fact.id)} />
                      {factTitle(list, fact)}
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          </div>
          <div class="pe-field">
            <span>Skill weights (1 nice to have, 5 core)</span>
            <div class="pa-weights">
              {editor.facts("skills").map((skill) => {
                const name = String(skill["name"] ?? "");
                const weight = variant.skillWeights.find((entry) => entry.skill === name)?.weight;
                return (
                  <label key={skill.id}>
                    <span>{name}</span>
                    <select value={weight === undefined ? "" : String(weight)} onChange={(event) => {
                        const raw = (event.currentTarget as HTMLSelectElement).value;
                        editor.setSkillWeight(variant.id, name, raw === "" ? undefined : Number(raw));
                      }}>
                      <option value="">–</option>
                      {[1, 2, 3, 4, 5].map((level) => (
                        <option key={level} value={String(level)}>
                          {level}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
          </div>
          <button type="button" class="plain pe-danger" onClick={() => editor.removeVariant(variant.id)}>
            Delete variant
          </button>
        </details>
      ))}
      <button type="button" class="plain pa-add" disabled={editor.profile.variants.length >= 3} onClick={() => editor.addVariant()}>
        + Add role variant {editor.profile.variants.length >= 3 ? "(max. 3)" : ""}
      </button>
      <div class="pa-savebar">
        <span>{editor.edits} unsaved changes</span>
        <button type="button" disabled={editor.edits === 0}>
          Save profile
        </button>
      </div>
    </div>
  );
}
