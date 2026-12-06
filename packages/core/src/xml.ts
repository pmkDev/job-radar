import { JobRadarError } from "./errors.js";

/** An element of a parsed XML document: attributes are skipped, text is the element's own text, trimmed. */
export interface XmlElement {
  name: string;
  text: string;
  children: XmlElement[];
}

const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"]]);

function malformed(detail: string): JobRadarError {
  return new JobRadarError("UNEXPECTED_RESPONSE", `Malformed XML: ${detail}`);
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (!entity.startsWith("#")) return NAMED_ENTITIES.get(entity) ?? match;
    const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    const surrogate = code >= 0xd800 && code <= 0xdfff;
    return code > 0 && code <= 0x10ffff && !surrogate ? String.fromCodePoint(code) : match;
  });
}

/** The index of the `>` that ends the tag starting at `from`, skipping quoted attribute values. */
function tagEnd(source: string, from: number): number {
  let quote = "";
  for (let i = from; i < source.length; i++) {
    const char = source.charAt(i);
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return i;
  }
  throw malformed("a tag is not closed");
}

/**
 * Parses an XML document into elements and text, without DOM and without dependencies, so it runs in
 * Node and in browsers. Supports elements, attributes (skipped), text, entities, CDATA, comments and
 * processing instructions. A document type declaration is rejected (it can define entities). Throws
 * `UNEXPECTED_RESPONSE` for anything that is not well-formed with a single root.
 */
export function parseXml(source: string): XmlElement {
  const stack: XmlElement[] = [];
  const texts: string[][] = [];
  let root: XmlElement | undefined;
  let i = 0;

  const close = (): void => {
    const element = stack.pop();
    const parts = texts.pop();
    if (!element || !parts) return;
    element.text = parts.join("").trim();
  };
  const addText = (text: string, raw: boolean): void => {
    const target = texts[texts.length - 1];
    if (target) target.push(raw ? text : decodeEntities(text));
    else if (text.trim() !== "") throw malformed("text outside the root element");
  };

  while (i < source.length) {
    if (source.charAt(i) !== "<") {
      const next = source.indexOf("<", i);
      const end = next === -1 ? source.length : next;
      addText(source.slice(i, end), false);
      i = end;
    } else if (source.startsWith("<!--", i)) {
      const end = source.indexOf("-->", i + 4);
      if (end === -1) throw malformed("a comment is not closed");
      i = end + 3;
    } else if (source.startsWith("<![CDATA[", i)) {
      const end = source.indexOf("]]>", i + 9);
      if (end === -1) throw malformed("a CDATA section is not closed");
      if (stack.length === 0) throw malformed("CDATA outside the root element");
      addText(source.slice(i + 9, end), true);
      i = end + 3;
    } else if (source.startsWith("<?", i)) {
      const end = source.indexOf("?>", i + 2);
      if (end === -1) throw malformed("a processing instruction is not closed");
      i = end + 2;
    } else if (source.startsWith("<!", i)) {
      throw malformed("document type declarations are not supported");
    } else if (source.startsWith("</", i)) {
      const end = source.indexOf(">", i);
      if (end === -1) throw malformed("an end tag is not closed");
      const name = source.slice(i + 2, end).trim();
      if (stack[stack.length - 1]?.name !== name) throw malformed(`unexpected end tag </${name}>`);
      close();
      i = end + 1;
    } else {
      const end = tagEnd(source, i + 1);
      const selfClosing = source.charAt(end - 1) === "/";
      const name = /^[^\s/>]+/.exec(source.slice(i + 1, end))?.[0];
      if (!name) throw malformed("a tag has no name");
      if (stack.length === 0 && root) throw malformed("more than one root element");
      const element: XmlElement = { name, text: "", children: [] };
      stack[stack.length - 1]?.children.push(element);
      root ??= element;
      stack.push(element);
      texts.push([]);
      if (selfClosing) close();
      i = end + 1;
    }
  }
  if (stack.length > 0) throw malformed(`element <${stack[stack.length - 1]?.name ?? ""}> is not closed`);
  if (!root) throw malformed("no root element");
  return root;
}

/** The direct children of `element` with this name. */
export function xmlChildren(element: XmlElement | undefined, name: string): XmlElement[] {
  return element ? element.children.filter((child) => child.name === name) : [];
}

/** The first direct child of `element` with this name. */
export function xmlChild(element: XmlElement | undefined, name: string): XmlElement | undefined {
  return xmlChildren(element, name)[0];
}

/** The text of the first direct child with this name; undefined when there is none. */
export function xmlText(element: XmlElement | undefined, name: string): string | undefined {
  return xmlChild(element, name)?.text;
}
