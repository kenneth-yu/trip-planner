import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TRIP_ID } from "@/fixtures/december-trip";
import { DayIdeas, type DayIdeaGroup } from "./day-ideas";
import { AddToDayForm, type DayChoice } from "./ideas/add-to-day";

const item = (id: string, title: string) => ({ id, title, second: null, onDate: null, time: null });
const dec8: DayChoice = { key: "2026-12-08", label: "Tue Dec 8", travel: false, times: [{ span: "From 9:00am, free all day", start: "2026-12-08T09:00", end: null }] };
const group = (over: Partial<DayIdeaGroup> = {}): DayIdeaGroup => ({
  city: "Shenzhen",
  anchor: "ideas-shenzhen",
  day: dec8,
  shown: [{ ...item("a", "Buy gold"), second: "Luohu Commercial City" }, item("b", "Massage")],
  total: 2,
  ...over,
});
const html = (groups: DayIdeaGroup[], addLabel: string | null = "Dec 8") => renderToStaticMarkup(createElement(DayIdeas, { tripId: TRIP_ID, addLabel, groups }));
const form = (day: DayChoice) => renderToStaticMarkup(createElement(AddToDayForm, { tripId: TRIP_ID, idea: { id: "a", onDate: null, time: null }, days: [day], action: () => undefined, pending: false, kept: null, chooseDay: false }));

describe("the ideas under a day", () => {
  it("lists each idea as a link to it on the Ideas page, with its quieter second line", () => {
    const out = html([group()]);
    expect(out).toContain("Ideas for Shenzhen");
    expect(out).toContain(`href="/trips/${TRIP_ID}/ideas#idea-row-a"`);
    expect(out).toContain("Luohu Commercial City");
    expect(out).not.toContain("See all");
  });

  it("gives an editor an Add to Dec 8 disclosure per idea, named for its idea, with no date in any link", () => {
    const out = html([group()]);
    expect(out.match(/<details/g)?.length).toBe(2);
    expect(out).toContain("Add to Dec 8");
    expect(out).toContain(" for Buy gold");
    expect(out).not.toMatch(/href="[^"]*\?[^"]*date=/);
  });

  it("posts the date and times in the form body, and nothing about the idea but its id", () => {
    const out = form(dec8);
    expect(out).toContain('name="date" value="2026-12-08"');
    expect(out).toContain('name="intent" value="schedule"');
    expect(out).toContain('name="ideaId" value="a"');
    for (const name of ["title", "note", "city", "place"]) expect(out).not.toContain(`name="${name}"`);
    expect(out).toContain("From 9:00am, free all day");
  });

  it("says a travel day is why no time is suggested, and a full day that nothing is free for two hours", () => {
    expect(form({ ...dec8, travel: true, times: [] })).toContain("travelling this day, so there are no times to suggest");
    expect(form({ ...dec8, travel: true, times: [] })).not.toContain("Nothing free");
    expect(form({ ...dec8, times: [] })).toContain("Nothing free for two hours in a row. Pick a time.");
  });

  it("gives a viewer, or anyone on a day that has passed, the list without any button or form", () => {
    const out = html([group({ day: null })], null);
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
