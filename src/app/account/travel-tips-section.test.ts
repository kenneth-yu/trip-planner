import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TravelTipsSection } from "./travel-tips-section";

vi.mock("./travel-tips-actions", () => ({ saveTravelTipsAction: async () => ({ status: "idle" }) }));

const render = (tipsOn: boolean, kindsOff: Parameters<typeof TravelTipsSection>[0]["kindsOff"]) => renderToStaticMarkup(createElement(TravelTipsSection, { tipsOn, kindsOff }));

describe("the Travel tips section of the account page", () => {
  it("is reachable at #travel-smarts and has the switch, the kinds that have tips and the note about warnings", () => {
    const html = render(true, []);
    expect(html).toContain('id="travel-smarts"');
    expect(html).toContain("Travel smarts");
    expect(html).toContain("> Travel tips</label>");
    expect(html).toContain('role="switch"');
    expect(html.match(/name="kind"/g)).toHaveLength(4);
    expect(html).toContain("Sleep on long flights");
    expect(html).toContain("Storing bags around check-in and check-out");
    expect(html).toContain("Back-to-back bookings at one hotel");
    expect(html).toContain("always show");
    expect(html).toContain("answer it with its dismiss button");
    expect(html).not.toContain("Border crossings");
    expect(html).not.toContain("Plans right after a long flight");
  });

  it("says who gets tips, including a viewer on both back-to-back bookings, and that the switches cover every trip (WP-122)", () => {
    const html = render(true, []);
    expect(html).not.toContain("only show to people who can edit");
    expect(html).toContain("People who can edit a trip get them all.");
    expect(html).toContain("On a trip you can only view, you get the back-to-back bookings tip when you are on both bookings.");
    expect(html).toContain("These switches apply to all your trips.");
  });

  it("reflects what is saved", () => {
    const html = render(false, ["bags"]);
    expect(html).not.toMatch(/name="tipsOn"[^>]*checked/);
    expect(html).toMatch(/checked="" value="airport"/);
    expect(html).not.toMatch(/checked="" value="bags"/);
  });

  it("says On or Off next to the switch", () => {
    expect(render(true, [])).toContain('<span aria-hidden="true">On</span>');
    expect(render(false, [])).toContain('<span aria-hidden="true">Off</span>');
  });

  it("shows the kinds while the switch is on and keeps them in the form, hidden, while it is off", () => {
    expect(render(true, [])).toMatch(/<fieldset>/);
    const off = render(false, ["bags"]);
    expect(off).toMatch(/<fieldset hidden="">/);
    expect(off.match(/name="kind"/g)).toHaveLength(4);
  });

  it("has a status region that is empty until saved", () => {
    expect(render(true, [])).toContain('<p role="status"></p>');
  });
});
