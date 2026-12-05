import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SmartLine, splitLead } from "./smart-line";
import { tipIconFor } from "./tip-icon";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("./smart-actions", () => ({ flagAction: vi.fn() }));

const render = (props: Partial<Parameters<typeof SmartLine>[0]> = {}) =>
  renderToStaticMarkup(createElement(SmartLine, { kind: "check", line: "Tight: 55 min to change planes at HKG.", why: "You land at Hong Kong at 1:25pm.", ...props }));

describe("the short line with Why?", () => {
  it("shows one line and a closed Why? button, with the explanation not visible", () => {
    const html = render();
    expect(html).toContain("Tight: 55 min to change planes at HKG.");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toMatch(/<div id="[^"]+" hidden="" class="[^"]*">/);
  });

  it("names the button after the line, so each Why? is different to a screen reader", () => {
    expect(render()).toContain('aria-label="Why? Tight: 55 min to change planes at HKG."');
  });

  it("ties the button to the panel it opens", () => {
    const html = render();
    const controls = /aria-controls="([^"]+)"/.exec(html)?.[1];
    expect(controls).toBeTruthy();
    expect(html).toContain(`id="${controls}"`);
  });

  it("opens in place with the explanation, an Also line and the actions", () => {
    const html = render({ defaultOpen: true, also: ["Separate bookings, 2 h 10 min apart."], children: createElement("button", { type: "button" }, "This is fine") });
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toMatch(/hidden=""/);
    expect(html).toContain("You land at Hong Kong at 1:25pm.");
    expect(html).toContain("Also: Separate bookings, 2 h 10 min apart.");
    expect(html).toContain("This is fine");
  });

  it("has no Also line when nothing else applies", () => {
    expect(render({ defaultOpen: true })).not.toContain("Also:");
  });

  it("marks checks and tips differently, and uses a plain 44px button class", () => {
    expect(render({ kind: "check" })).toContain('data-kind="check"');
    expect(render({ kind: "tip" })).toContain('data-kind="tip"');
    expect(render()).toContain("quiet");
  });
});

describe("a tip is a callout", () => {
  const bag = "8 hours between check-out and leaving. Store your bags?";
  const tip = (props: Partial<Parameters<typeof SmartLine>[0]> = {}) => render({ kind: "tip", tipKind: "bags", line: bag, ...props });

  it("is a note named Tip with the first sentence bold and the copy unchanged", () => {
    const html = tip();
    expect(html).toContain('role="note"');
    expect(html).toContain('aria-label="Tip"');
    expect(html).toMatch(/<strong class="[^"]*">8 hours between check-out and leaving\.<\/strong> Store your bags\?/);
  });

  it("keeps the whole line plain when there is no first sentence break", () => {
    const html = tip({ line: "Leave the hotel by noon.", tipKind: "airport" });
    expect(html).not.toContain("<strong");
    expect(html).toContain("Leave the hotel by noon.");
  });

  it("splits only on the first sentence break", () => {
    expect(splitLead("One. Two. Three.")).toEqual({ lead: "One.", rest: " Two. Three." });
    expect(splitLead("No break")).toEqual({ lead: "", rest: "No break" });
  });

  it("has a decorative icon that matches the kind", () => {
    const html = tip();
    expect(html).toMatch(/<svg[^>]*data-icon="bags"[^>]*aria-hidden="true"/);
    expect(tipIconFor("airport")).toBe("airport");
    expect(tipIconFor("sleep")).toBe("sleep");
    expect(tipIconFor("arrival")).toBe("other");
    expect(tipIconFor("border")).toBe("other");
    expect(tipIconFor(undefined)).toBe("other");
  });

  it("keeps Why?, the explanation, Also and the buttons inside the callout", () => {
    const html = tip({ defaultOpen: true, also: ["Sleep tip."], children: createElement("button", { type: "button" }, "Hide tips like this") });
    const note = html.slice(html.indexOf('role="note"'));
    for (const text of ["Why?", "You land at Hong Kong", "Also: Sleep tip.", "Hide tips like this"]) expect(note).toContain(text);
  });

  it("leaves a check as a plain warning line with no note and no icon", () => {
    const html = render({ kind: "check" });
    expect(html).not.toContain("role=");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<strong");
  });
});

describe("Got it on a tip (WP-60)", () => {
  const flag = { tripId: "00000000-0000-4000-8300-000000000001", anchor: "0123456789abcdef" };
  const tip = (withFlag: boolean) => render({ kind: "tip", tipKind: "bags", line: "About 8 hours before check-in. Store your bags?", flag: withFlag ? flag : undefined });

  it("sits on the line next to Why?, outside the folded panel, as an outlined 44px button named after the line", () => {
    const html = tip(true);
    const line = html.slice(0, html.indexOf("hidden=\"\""));
    expect(line).toMatch(/Why\?<\/button><button type="button" class="[^"]+" aria-label="Got it: About 8 hours before check-in. Store your bags\?">Got it<\/button>/);
  });

  it("is not there without a flag to dismiss, and never on a check", () => {
    expect(tip(false)).not.toContain("Got it");
    expect(render({ flag })).toContain("Got it");
    expect(render()).not.toContain("Got it");
  });
});
