import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const css = (name: string) => readFileSync(path.join(process.cwd(), "src/app/ui", name), "utf8");
const rule = (source: string, selector: string) => {
  const start = source.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} is not in the stylesheet`);
  return source.slice(start, source.indexOf("}", start));
};

describe("folded summaries and two line choices", () => {
  it("keeps the disclosure arrow on the folded summaries and a 44px target", () => {
    const summary = rule(css("page.module.css"), ".summaryRow");
    expect(summary).toContain("display: list-item");
    expect(summary).toContain("min-height: 44px");
  });

  it("aligns the two line Show as busy choice to the top, with its checkbox nudged down", () => {
    const form = css("item-form/item-form.module.css");
    expect(rule(form, ".choiceTop")).toContain("align-items: flex-start");
    expect(rule(form, ".choiceTop input")).toMatch(/margin-top: [1-9]/);
    expect(form.indexOf(".choiceTop input {")).toBeGreaterThan(form.indexOf(".choice input {"));
  });
});
