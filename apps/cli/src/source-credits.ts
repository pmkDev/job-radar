import type { SourcePlugin } from "@job-radar/core";

/**
 * What the snapshot names about one source: its name and link, taken from the plugin's declaration.
 * Same shape and rules as the web footer's `SourceCredit` (apps/web/src/source-credits.ts), without the
 * terms review notes; keep the two in step.
 */
export interface SourceCredit {
  id: string;
  label: string;
  /** The source's site; undefined unless it is an http or https URL. */
  siteUrl?: string;
  /** The text and link the source asks for, where the plugin declares one and its link is an http or https URL. */
  attribution?: { text: string; url: string };
}

function isWebUrl(url: string): boolean {
  const protocol = URL.parse(url)?.protocol;
  return protocol === "http:" || protocol === "https:";
}

/** One credit per plugin, in plugin order. */
export function sourceCredits(plugins: readonly SourcePlugin[]): SourceCredit[] {
  return plugins.map(({ id, label, site, terms: { attribution } }) => ({
    id,
    label,
    ...(isWebUrl(site) ? { siteUrl: site } : {}),
    ...(attribution && isWebUrl(attribution.url) ? { attribution: { text: attribution.text, url: attribution.url } } : {}),
  }));
}

/** "Sources:" and one line per source: its label, then the text the source asks for (if any) and the link. */
export function formatCredits(credits: readonly SourceCredit[]): string {
  const lines = credits.map(({ label, siteUrl, attribution }) => {
    const link = attribution?.url ?? siteUrl;
    const text = attribution && attribution.text !== label ? `${attribution.text}, ` : "";
    return `  ${label}: ${text}${link ?? "no link"}`;
  });
  return ["Sources:", ...lines].join("\n");
}
