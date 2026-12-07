import type { Messages } from "../i18n/en.js";
import type { SourceCredit } from "../source-credits.js";

interface SourceFooterProps {
  credits: readonly SourceCredit[];
  messages: Messages;
}

/**
 * Every source, named and linked as its plugin declares: the attribution it asks for (else its name) as a link
 * to its site, a link to its terms and, where the repository documents it, that the terms were not checked.
 */
export function SourceFooter({ credits, messages }: SourceFooterProps) {
  const { footer } = messages;
  return (
    <footer class="credits">
      <h2>{footer.title}</h2>
      <p>{footer.note}</p>
      <ul>
        {credits.map(({ id, label, siteUrl, termsUrl, attribution, termsCheck, notice }) => (
          <li key={id} data-source={id}>
            {attribution ? (
              <a href={attribution.url} target="_blank" rel="noopener noreferrer">
                {attribution.text}
              </a>
            ) : siteUrl ? (
              <a href={siteUrl} target="_blank" rel="noopener noreferrer">
                {label}
              </a>
            ) : (
              label
            )}
            {termsUrl && (
              <>
                {" · "}
                <a href={termsUrl} target="_blank" rel="noopener noreferrer">
                  {footer.terms}
                </a>
              </>
            )}
            {termsCheck && ` · ${footer.termsCheck[termsCheck]}`}
            {notice && (
              <>
                {" · "}
                <span class="notice">{messages.sourceNotices[notice]}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </footer>
  );
}
