import type { JSX } from "preact";
import { isWebUrl } from "../radar.js";

/** Longest line that can be a heading. */
const HEADING_LENGTH = 60;

/** A bullet at the start of a line: "• " from HTML lists, "- " and "– " for lists typed as text. */
const BULLET = /^(?:•|-|–) /;

/** http(s) addresses, without punctuation that closes the sentence around them. */
const ADDRESS = /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]])/g;

/** A short line without closing punctuation that more text follows reads as a heading. */
function isHeading(line: string, next: string | undefined): boolean {
  return next !== undefined && line.length <= HEADING_LENGTH && !/[.,;!?]$/.test(line);
}

/** A line of text with its web addresses as links that open in a new tab; everything else stays text, never markup. */
function Line({ text }: { text: string }) {
  // With a capture group, split puts the addresses at the odd positions.
  return (
    <>
      {text.split(ADDRESS).map((part, index) =>
        index % 2 === 1 && isWebUrl(part) ? (
          <a key={index} href={part} target="_blank" rel="noopener noreferrer">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}

/**
 * A posting's full text as the core returns it: plain text, one block per line, "• " before list items. Lines that
 * start like a list item form a list, a short line without closing punctuation that more text follows is a heading,
 * and every other line is a paragraph. The text is rendered as text nodes and links, never as HTML.
 */
export function PostingText({ text }: { text: string }) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const blocks: JSX.Element[] = [];
  let items: string[] = [];
  const endList = () => {
    if (items.length === 0) return;
    const list = items;
    blocks.push(
      <ul key={blocks.length}>
        {list.map((item, index) => (
          <li key={index}>
            <Line text={item} />
          </li>
        ))}
      </ul>,
    );
    items = [];
  };
  lines.forEach((line, index) => {
    const bullet = BULLET.exec(line);
    if (bullet) {
      items.push(line.slice(bullet[0].length));
      return;
    }
    endList();
    blocks.push(
      isHeading(line, lines[index + 1]) ? (
        <h3 key={blocks.length}>{line}</h3>
      ) : (
        <p key={blocks.length}>
          <Line text={line} />
        </p>
      ),
    );
  });
  endList();
  return <div class="posting-text reading">{blocks}</div>;
}
