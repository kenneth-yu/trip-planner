import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackMark, Lockup } from "./brand";

describe("the Seecha lockup", () => {
  it.each([
    ["large", 44],
    ["small", 32],
  ] as const)("at %s size shows the %i px mark, hidden from assistive tech, beside the live text seecha", (size, px) => {
    const html = renderToStaticMarkup(createElement(Lockup, { size }));
    expect(html).toMatch(/^<p class="[^"]*"><picture aria-hidden="true" class="[^"]*">/);
    expect(html).toContain(`<img src="/icon.svg" alt="" width="${px}" height="${px}"/>`);
    expect(html).toMatch(/<span class="[^"]*">seecha<\/span><\/p>$/);
  });

  it("swaps to the plum night tile in dark mode with no script, through a picture source", () => {
    expect(renderToStaticMarkup(createElement(Lockup, { size: "large" }))).toContain('<source srcSet="/mark-dark.svg" media="(prefers-color-scheme: dark)"/>');
  });

  it("serves a dark mark that is the app icon on the plum night tile the dark favicon uses, nothing else changed", () => {
    const pub = path.join(import.meta.dirname, "..", "..", "..", "..", "public");
    const icon = readFileSync(path.join(pub, "icon.svg"), "utf8");
    expect(icon.match(/#a7b0f2/g)).toHaveLength(1);
    expect(readFileSync(path.join(pub, "favicon.svg"), "utf8")).toContain("fill:#1c1636");
    expect(readFileSync(path.join(pub, "mark-dark.svg"), "utf8")).toBe(icon.replace("#a7b0f2", "#1c1636"));
  });

  it("hides the whole back link mark, word included, so the link is still named by its own text", () => {
    expect(renderToStaticMarkup(createElement(BackMark))).toMatch(/^<span aria-hidden="true" class="[^"]*"><picture aria-hidden="true"[^>]*>.*width="24" height="24".*<\/picture><span class="[^"]*">seecha<\/span><\/span>$/);
  });
});
