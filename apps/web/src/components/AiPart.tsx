import type { ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import type { Messages } from "../i18n/en.js";

interface AiPartProps {
  /** The part's name, for example "Fit explanation". */
  heading: string;
  /** The provider and model the part's calls go to; shown beside the heading. */
  provider: string;
  model: string;
  /** Extra classes of the section, for the part's own styling and for tests. */
  class?: string;
  messages: Messages;
  children: ComponentChildren;
}

/**
 * The container all AI parts of the detail page share (fit explanation, tailored CV, application answers, employer
 * research): an "AI" marker, the heading, the provider and model, and a toggle that collapses the body. A collapsed
 * body stays mounted and only hidden, so expanding it again makes no new request.
 */
export function AiPart({ heading, provider, model, class: extra, messages, children }: AiPartProps) {
  const [collapsed, setCollapsed] = useState(false);
  const bodyId = useId();
  const texts = messages.aiPart;
  return (
    <section class={`explanation ai-part${extra ? ` ${extra}` : ""}`} aria-label={heading}>
      <header class="ai-part-head">
        <span class="ai-badge" title={texts.badgeTitle}>
          {texts.badge}
        </span>
        <h3>{heading}</h3>
        <span class="ai-source" data-part="ai-source">
          {texts.source(provider, model)}
        </span>
        <button type="button" class="plain ai-toggle" aria-expanded={!collapsed} aria-controls={bodyId} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? texts.expand : texts.collapse}
        </button>
      </header>
      <div class="ai-part-body" id={bodyId} hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
