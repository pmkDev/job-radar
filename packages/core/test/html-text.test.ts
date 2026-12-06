import { describe, expect, it } from "vitest";
import { htmlToText } from "@job-radar/core";

describe("htmlToText", () => {
  it("puts blocks on their own lines, marks list items and decodes entities", () => {
    expect(htmlToText("<p>A &amp; B</p><h3>Tasks</h3><ul><li>One</li><li>Two</li></ul><p>x<br/>y</p>")).toBe(
      "A & B\nTasks\n• One\n• Two\nx\ny",
    );
  });

  it("keeps table cells apart and drops comments and scripts", () => {
    expect(htmlToText('<!-- a > b --><script>x()</script><table><tr><td>Place</td><td>Berlin</td></tr></table>')).toBe("Place Berlin");
  });

  it("leaves unknown and object-property-like entities as they are", () => {
    expect(htmlToText("<p>&constructor; &toString; &nosuch;</p>")).toBe("&constructor; &toString; &nosuch;");
  });

  it("decodes typographic quotes and keeps references to surrogates or beyond Unicode as they are", () => {
    expect(htmlToText("<p>&ldquo;it&rsquo;s&rdquo; &#xD800; &#99999999;</p>")).toBe("“it’s” &#xD800; &#99999999;");
  });
});
