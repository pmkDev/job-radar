import { describe, expect, it } from "vitest";
import { parseXml, xmlChild, xmlChildren, xmlText } from "@job-radar/core";

describe("parseXml", () => {
  it("reads nested elements, text, attributes-free and self-closing tags", () => {
    const root = parseXml('<?xml version="1.0" encoding="UTF-8"?>\n<!-- note -->\n<a>\n <b>one</b>\n <b>two</b><c/><d></d>\n</a>');
    expect(root.name).toBe("a");
    expect(xmlChildren(root, "b").map((child) => child.text)).toEqual(["one", "two"]);
    expect(xmlChild(root, "c")?.text).toBe("");
    expect(xmlText(root, "d")).toBe("");
    expect(xmlText(root, "missing")).toBeUndefined();
  });

  it("decodes entities and numeric references, and keeps CDATA literally", () => {
    const root = parseXml("<a><b>x &amp; y &lt;z&gt; &#39;q&#x27; &quot;&apos; &unknown;</b><c><![CDATA[<p>a &amp; b</p>]]></c></a>");
    expect(xmlText(root, "b")).toBe("x & y <z> 'q' \"' &unknown;");
    expect(xmlText(root, "c")).toBe("<p>a &amp; b</p>");
  });

  it("leaves entity names that are no XML entities alone, also names of built-in properties", () => {
    expect(xmlText(parseXml("<a><b>&constructor; &toString;</b></a>"), "b")).toBe("&constructor; &toString;");
  });

  it("skips attributes, also with > inside quotes", () => {
    const root = parseXml('<a x="1>2" y=\'3\'><b k="v">t</b></a>');
    expect(xmlText(root, "b")).toBe("t");
  });

  it("handles deeply nested input without recursion limits", () => {
    const depth = 50_000;
    const root = parseXml("<a>".repeat(depth) + "x" + "</a>".repeat(depth));
    expect(root.name).toBe("a");
  });

  it.each([
    ["empty input", ""],
    ["text only", "maintenance"],
    ["an unclosed element", "<a><b></a>"],
    ["a mismatched end tag", "<a></b>"],
    ["an unterminated tag", "<a"],
    ["an unterminated CDATA", "<a><![CDATA[x</a>"],
    ["a document type declaration", '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'],
    ["two roots", "<a></a><b></b>"],
    ["text after the root", "<a></a>trailing"],
    ["an HTML error page", "<html><body><p>Page Not Found</body></html>"],
  ])("rejects %s with UNEXPECTED_RESPONSE", (_label, source) => {
    expect(() => parseXml(source)).toThrow(expect.objectContaining({ code: "UNEXPECTED_RESPONSE" }));
  });
});
