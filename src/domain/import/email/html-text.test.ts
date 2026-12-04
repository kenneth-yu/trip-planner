import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FUZZ_SEED, fuzzParams } from "../fuzz-config";
import { decodeEntities, htmlToText, normalizeText } from "./html-text";
import { MAX_EMAIL_BYTES } from "./types";

describe("htmlToText", () => {
  it("drops script, style and head, whatever the case", () => {
    const html = "<HEAD><title>Hidden title</title></HEAD><body><STYLE>p{}</STYLE><p>Flight CX509</p><script>alert('Flight ZZ999')</script></body>";
    expect(htmlToText(html)).toBe("Flight CX509");
  });

  it("turns block tags into line breaks and paragraphs into blank lines", () => {
    expect(htmlToText("<div>One</div><div>Two</div><p>Three</p><p>Four<br>Five</p>")).toBe("One\nTwo\n\nThree\n\nFour\nFive");
  });

  it("keeps table cells of a row on one line", () => {
    expect(htmlToText("<table><tr><td>Departs</td><td>NRT</td><td>8:50am</td></tr><tr><td>Arrives</td><td>HKG</td></tr></table>")).toBe("Departs NRT 8:50am\nArrives HKG");
  });

  it("decodes the common entities once, and leaves unknown ones", () => {
    expect(decodeEntities("Dec&nbsp;5 &amp; 6 &lt;ok&gt; &#8594; &#x2192; &quot;x&quot; &unknown; &amp;lt;")).toBe("Dec 5 & 6 <ok> → → \"x\" &unknown; &lt;");
  });

  it("drops numeric entities that are not usable characters", () => {
    expect(decodeEntities("a&#0;b&#55357;c&#1114112;d")).toBe("a b c d");
  });

  it("removes comments and keeps a lone angle bracket as text", () => {
    expect(htmlToText("<!-- Flight ZZ999 -->1 < 2 and 3 > 2")).toBe("1 < 2 and 3 > 2");
  });

  it("does not let an unclosed script or tag reveal the rest of the email", () => {
    expect(htmlToText("Before<script>Flight ZZ999")).toBe("Before");
    expect(htmlToText("Before<a href=")).toBe("Before");
  });

  it("reads a long run of unterminated tags without slowing down", () => {
    expect(htmlToText("<script ".repeat(260000))).toBe("");
    expect(htmlToText("<p ".repeat(600000))).toBe("");
    expect(htmlToText("<!--".repeat(500000))).toBe("");
  });

  it("reads at most MAX_EMAIL_BYTES characters", () => {
    expect(htmlToText(`<p>${"a".repeat(MAX_EMAIL_BYTES + 5000)}</p>`).length).toBeLessThanOrEqual(MAX_EMAIL_BYTES);
  });

  it("normalises spaces and runs of blank lines", () => {
    expect(normalizeText("a   b\r\n\r\n\r\n\r\n c​\n")).toBe("a b\n\nc");
  });

  it(`never throws and never keeps a tag (seed ${FUZZ_SEED})`, () => {
    const tagged = fc.array(fc.constantFrom("<p>", "</p>", "<br/>", "<script>", "</script>", "<style>", "&amp;", "&#x41;", "text ", "<", ">", "<!--", "-->", "<td>", "\n"), { maxLength: 40 }).map((p) => p.join(""));
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary", maxLength: 200 }), tagged), (html) => {
        const text = htmlToText(html);
        expect(text).not.toMatch(/<\/?(?:p|br|script|style|td)\b/i);
        expect(text).toBe(normalizeText(text));
      }),
      fuzzParams(),
    );
  });
});
