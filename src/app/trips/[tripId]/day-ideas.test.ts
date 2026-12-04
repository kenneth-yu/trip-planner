import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TRIP_ID } from "@/fixtures/december-trip";
import { DayIdeas, type DayIdeaGroup } from "./day-ideas";

const item = (id: string, title: string) => ({ id, title, second: null, note: "", place: null, onDate: null, time: null });
const group = (over: Partial<DayIdeaGroup> = {}): DayIdeaGroup => ({
  city: "Shenzhen",
  anchor: "ideas-shenzhen",
  day: { key: "2026-12-08", label: "Tue Dec 8", times: [{ span: "all day", start: "2026-12-08T09:00", end: null }] },
  shown: [{ ...item("a", "Buy gold"), second: "Luohu Commercial City" }, item("b", "Massage")],
  total: 2,
  ...over,
});
const html = (groups: DayIdeaGroup[], canEdit = true) => renderToStaticMarkup(createElement(DayIdeas, { tripId: TRIP_ID, dateLabel: "Dec 8", groups, canEdit }));

describe("the ideas under a day", () => {
  it("lists each idea as a link to it on the Ideas page, with its quieter second line", () => {
    const out = html([group()]);
    expect(out).toContain("Ideas for Shenzhen");
    expect(out).toContain(`href="/trips/${TRIP_ID}/ideas#idea-row-a"`);
    expect(out).toContain("Luohu Commercial City");
    expect(out).not.toContain("See all");
  });

  it("gives an editor an Add to Dec 8 disclosure per idea with the date in the form body, never in a link", () => {
    const out = html([group()]);
    expect(out.match(/<details/g)?.length).toBe(2);
    expect(out).toContain("Add to Dec 8");
    expect(out).toContain('name="date" value="2026-12-08"');
    expect(out).toContain('name="intent" value="schedule"');
    expect(out).not.toMatch(/href="[^"]*\?[^"]*date=/);
  });

  it("gives a viewer the list without any button or form", () => {
    const out = html([group()], false);
    expect(out).toContain("Buy gold");
    expect(out).not.toContain("<details");
    expect(out).not.toContain("<form");
    expect(out).not.toContain("<button");
  });

  it("ends with See all and the count, linking to the city's group, when there are more than shown", () => {
    const out = html([group({ total: 7 })]);
    expect(out).toContain(`href="/trips/${TRIP_ID}/ideas#ideas-shenzhen"`);
    expect(out).toContain("See all 7 ideas for Shenzhen");
  });

  it("is nothing at all when the day has no matching ideas", () => {
    expect(html([])).toBe("");
  });

  it("has one list for each city on a travel day", () => {
    const out = html([group(), group({ city: "Hong Kong", anchor: "ideas-hong-kong", shown: [item("c", "Dim sum")], total: 1 })]);
    expect(out).toContain("Ideas for Shenzhen");
    expect(out).toContain("Ideas for Hong Kong");
  });
});
