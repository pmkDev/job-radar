/**
 * PROTOTYPE, throwaway: three variants of a page to edit the whole profile (facts of the master profile and the role
 * variants), switchable via `?variant=A|B|C`, in the profile section of the existing settings dialog. Only the
 * development server shows it (`npm run dev`, then open `/?variant=A`). Edits stay in memory and are never saved; the
 * profile saved in this browser is only read, and an invented sample stands in when there is none.
 *
 * Question it answers: what should the profile editor look like? Not for main: once a variant has won, the winner is
 * rewritten properly and this folder stays on its branch.
 */
import type { Profile, ProfileStore } from "@job-radar/core";
import { useEffect, useState } from "preact/hooks";
import { editorOf, SAMPLE_PROFILE } from "./profile-editor-model.js";
import { PrototypeSwitcher } from "./PrototypeParts.js";
import { VariantA } from "./ProfileEditorVariantA.js";
import { VariantB } from "./ProfileEditorVariantB.js";
import { VariantC } from "./ProfileEditorVariantC.js";
import "./profile-editor-prototype.css";

const VARIANTS = [
  { key: "A", name: "Form sections", Component: VariantA },
  { key: "B", name: "CV with role lens", Component: VariantB },
  { key: "C", name: "Fact table × role matrix", Component: VariantC },
] as const;

/** The variant asked for in the address, on the development server only; undefined shows the normal profile page. */
export function profilePrototypeVariant(): string | undefined {
  if (!import.meta.env.DEV) return undefined;
  const asked = new URLSearchParams(window.location.search).get("variant")?.toUpperCase();
  return asked === undefined ? undefined : VARIANTS.some((variant) => variant.key === asked) ? asked : "A";
}

export function ProfileEditorPrototype({ store, initial }: { store: ProfileStore; initial: string }) {
  const [variant, setVariant] = useState(initial);
  const [profile, setProfile] = useState<Profile | undefined>();
  const [source, setSource] = useState<"stored" | "sample">("sample");
  const [edits, setEdits] = useState(0);
  const [showState, setShowState] = useState(false);
  useEffect(() => {
    store.load().then(
      (stored) => {
        setSource(stored ? "stored" : "sample");
        setProfile(structuredClone(stored ?? SAMPLE_PROFILE));
      },
      () => setProfile(structuredClone(SAMPLE_PROFILE)),
    );
  }, [store]);
  if (!profile) return <p class="setting-hint">Loading…</p>;
  const editor = editorOf(profile, edits, (change) => {
    setProfile((current) => (current ? change(current) : current));
    setEdits((count) => count + 1);
  });
  const Current = (VARIANTS.find((entry) => entry.key === variant) ?? VARIANTS[0]).Component;
  return (
    <div class="pe-root" data-variant={variant}>
      <p class="pe-banner">
        Prototype {variant}: {source === "stored" ? "your saved profile, read only: edits stay in this page" : "invented sample profile (none saved in this browser)"}. Nothing is saved.
      </p>
      <Current editor={editor} />
      {showState && (
        <div class="pe-state">
          <button type="button" class="plain" onClick={() => setShowState(false)}>
            Close state
          </button>
          <pre>{JSON.stringify(profile, null, 2)}</pre>
        </div>
      )}
      <PrototypeSwitcher variants={VARIANTS} current={variant} onChange={setVariant} edits={edits} onShowState={() => setShowState((shown) => !shown)} />
    </div>
  );
}
