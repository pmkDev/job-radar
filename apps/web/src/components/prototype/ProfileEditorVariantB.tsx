/**
 * PROTOTYPE variant B, "CV with role lens": the profile is shown as the CV it describes, and is edited where it reads.
 * Tabs on top switch the lens: "Profile" edits facts in place (click an entry); a role variant greys out the facts it
 * does not build on (click to include or leave out) and puts weight dots beside the skills. The goals of the variant
 * sit beside the page as one sentence with blanks. Primary affordance: click on the CV.
 */
import { REGIONS, SENIORITY_LEVELS } from "@job-radar/core";
import { useState } from "preact/hooks";
import { FACT_LISTS } from "../../profile-import.js";
import { factDetail, factTitle, LIST_LABELS, SINGULAR, type Editor, type FactList, type FactRecord } from "./profile-editor-model.js";
import { Chips, FactForm, toggled } from "./PrototypeParts.js";

const PROFILE = "profile";

export function VariantB({ editor }: { editor: Editor }) {
  const [lens, setLens] = useState(PROFILE);
  const [editing, setEditing] = useState<string | undefined>();
  const variant = editor.profile.variants.find((entry) => entry.id === lens);
  const contact = editor.facts("contact");
  const name = contact.find((fact) => fact["kind"] === "name");
  const allFacts = FACT_LISTS.filter((list) => list !== "contact").flatMap((list) => editor.facts(list));

  const entry = (list: FactList, fact: FactRecord) => {
    if (!variant && editing === fact.id) {
      return (
        <div class="pb-entry pb-editing" key={fact.id}>
          <FactForm editor={editor} list={list} fact={fact} />
          <div class="pb-entry-actions">
            <button type="button" onClick={() => setEditing(undefined)}>
              Done
            </button>
            <button type="button" class="plain pe-danger" onClick={() => editor.removeFact(list, fact.id)}>
              Delete
            </button>
          </div>
        </div>
      );
    }
    const included = variant ? variant.factIds.includes(fact.id) : true;
    const click = () => (variant ? editor.toggleFactInVariant(variant.id, fact.id) : setEditing(fact.id));
    const achievements = list === "positions" && Array.isArray(fact["achievements"]) ? (fact["achievements"] as string[]) : [];
    return (
      <div class="pb-entry" key={fact.id} data-included={included} data-uncertain={fact.uncertain === true} role="button" tabIndex={0} title={variant ? (included ? "Click to leave out of this direction" : "Click to include") : "Click to edit"} onClick={click} onKeyDown={(event) => event.key === "Enter" && click()}>
        <div class="pb-entry-line">
          <strong>{factTitle(list, fact) || <em>(empty)</em>}</strong>
          <span class="pb-muted">{factDetail(list, fact)}</span>
          {fact.uncertain === true && !variant && (
            <button
              type="button"
              class="pb-confirm"
              onClick={(event) => {
                event.stopPropagation();
                editor.confirmFact(list, fact.id);
              }}
            >
              uncertain · confirm
            </button>
          )}
          {variant && <span class="pb-toggle">{included ? "✓ used" : "left out"}</span>}
        </div>
        {typeof fact["summary"] === "string" && <p class="pb-summary">{fact["summary"]}</p>}
        {achievements.length > 0 && (
          <ul>
            {achievements.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  const skill = (fact: FactRecord) => {
    if (!variant) return entry("skills", fact);
    const skillName = String(fact["name"] ?? "");
    const weight = variant.skillWeights.find((weightEntry) => weightEntry.skill === skillName)?.weight ?? 0;
    const included = variant.factIds.includes(fact.id);
    return (
      <div class="pb-skill" key={fact.id} data-included={included}>
        <button type="button" class="pb-skill-name" onClick={() => editor.toggleFactInVariant(variant.id, fact.id)}>
          {skillName}
        </button>
        <span class="pb-dots" aria-label={`Weight of ${skillName}`}>
          {[1, 2, 3, 4, 5].map((level) => (
            <button type="button" key={level} aria-label={`${level}`} data-on={level <= weight} onClick={() => editor.setSkillWeight(variant.id, skillName, level === weight ? undefined : level)} />
          ))}
        </span>
      </div>
    );
  };

  return (
    <div class="pb">
      <div class="pb-lenses" role="tablist">
        <button type="button" role="tab" aria-selected={lens === PROFILE} onClick={() => setLens(PROFILE)}>
          Profile
        </button>
        {editor.profile.variants.map((entryVariant) => (
          <button type="button" role="tab" key={entryVariant.id} aria-selected={lens === entryVariant.id} onClick={() => setLens(entryVariant.id)}>
            {entryVariant.label || "(unnamed)"}
          </button>
        ))}
        {editor.profile.variants.length < 3 && (
          <button type="button" class="pb-newlens" onClick={() => setLens(editor.addVariant())}>
            + Direction
          </button>
        )}
      </div>
      <div class="pb-layout">
        <article class="pb-paper">
          <header>
            <h2>{name ? String(name["value"]) : "Your name"}</h2>
            <p class="pb-muted">
              {contact
                .filter((fact) => fact["kind"] !== "name")
                .map((fact) => String(fact["value"]))
                .join(" · ")}
            </p>
            {variant && <p class="pb-target">{variant.targetRole || "Target role?"}</p>}
          </header>
          {(["positions", "skills", "languages", "education", "certifications"] as const).map((list) => (
            <section key={list} class="pb-section" data-list={list}>
              <h3>{LIST_LABELS[list]}</h3>
              <div class={list === "skills" ? "pb-skills" : undefined}>{editor.facts(list).map((fact) => (list === "skills" ? skill(fact) : entry(list, fact)))}</div>
              {!variant && (
                <button type="button" class="plain pb-add" onClick={() => setEditing(editor.addFact(list))}>
                  + {SINGULAR[list]}
                </button>
              )}
            </section>
          ))}
        </article>
        <aside class="pb-margin">
          {!variant && (
            <>
              <h4>Editing the profile</h4>
              <p class="setting-hint">Click any entry to edit it. Facts are shared by all directions. Switch to a direction above to pick which facts it uses and how much each skill weighs.</p>
              <p class="setting-hint">Contact details:</p>
              {contact.map((fact) => (
                <FactForm key={fact.id} editor={editor} list="contact" fact={fact} />
              ))}
            </>
          )}
          {variant && (
            <div class="pb-sentence">
              <h4>
                <input class="pb-inline" value={variant.label} aria-label="Name of the direction" onInput={(event) => editor.updateVariant(variant.id, (current) => ({ ...current, label: (event.currentTarget as HTMLInputElement).value }))} />
              </h4>
              <p>
                I'm looking for{" "}
                <input class="pb-inline" value={variant.targetRole} placeholder="target role" aria-label="Target role" onInput={(event) => editor.updateVariant(variant.id, (current) => ({ ...current, targetRole: (event.currentTarget as HTMLInputElement).value }))} />{" "}
                roles at level
              </p>
              <Chips choices={SENIORITY_LEVELS} chosen={variant.seniority ?? []} onToggle={(level) => editor.updateVariant(variant.id, (current) => ({ ...current, seniority: toggled(current.seniority, level) }))} />
              <p>working</p>
              <Chips choices={["remote", "hybrid", "on-site"] as const} chosen={variant.conditions.workModels ?? []} onToggle={(model) => editor.updateVariant(variant.id, (current) => ({ ...current, conditions: { ...current.conditions, workModels: toggled(current.conditions.workModels, model) } }))} />
              <p>in</p>
              <select
                value={variant.conditions.regions?.[0] ?? ""}
                aria-label="Region"
                onChange={(event) => {
                  const region = (event.currentTarget as HTMLSelectElement).value;
                  editor.updateVariant(variant.id, (current) => ({ ...current, conditions: { ...current.conditions, regions: region === "" ? [] : [region] } }));
                }}
              >
                <option value="">anywhere</option>
                {REGIONS.map((region) => (
                  <option key={region.id} value={region.id}>
                    {region.label}
                  </option>
                ))}
              </select>
              <p>
                for at least{" "}
                <input
                  class="pb-inline pb-number"
                  type="number"
                  placeholder="–"
                  aria-label="Minimum salary per year in EUR"
                  value={variant.conditions.minimumSalary?.amount ?? ""}
                  onInput={(event) => {
                    const raw = (event.currentTarget as HTMLInputElement).value;
                    editor.updateVariant(variant.id, (current) => {
                      const { minimumSalary: _old, ...rest } = current.conditions;
                      return { ...current, conditions: raw === "" ? rest : { ...rest, minimumSalary: { amount: Number(raw), currency: "EUR", period: "year" } } };
                    });
                  }}
                />{" "}
                EUR a year.
              </p>
              <p class="setting-hint">
                Uses {variant.factIds.length} of {allFacts.length} facts. Click entries on the page to include or leave them out; dots weigh a skill (5 = core).
              </p>
              <button type="button" class="plain pe-danger" onClick={() => (editor.removeVariant(variant.id), setLens(PROFILE))}>
                Delete this direction
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
