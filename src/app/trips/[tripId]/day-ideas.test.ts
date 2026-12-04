import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TRIP_ID } from "@/fixtures/december-trip";
import { DayIdeas } from "./day-ideas";

const line = { city: "Shenzhen", line: "2 ideas for Shenzhen" };
const html = (lines: (typeof line)[]) => renderToStaticMarkup(createElement(DayIdeas, { tripId: TRIP_ID, lines }));

describe("the line about ideas at the end of a day", () => {
  it("is one link to that city's group on the ideas page, saying how many, and expands nothing", () => {
    const out = html([line]);
    expect(out).toContain(`href="/trips/${TRIP_ID}/ideas#ideas-shenzhen"`);
    expect(out).toContain("2 ideas for Shenzhen</a>");
    expect(out).not.toContain("<button");
    expect(out).not.toContain("aria-expanded");
  });

  it("is nothing at all when the city has no open ideas", () => {
    expect(html([])).toBe("");
  });

  it("is one link for each city on a travel day, each to its own group", () => {
    const out = html([line, { city: "Hong Kong", line: "1 idea for Hong Kong" }]);
    expect(out).toContain("2 ideas for Shenzhen");
    expect(out).toContain("1 idea for Hong Kong");
    expect(out).toContain("#ideas-hong-kong");
  });
});
