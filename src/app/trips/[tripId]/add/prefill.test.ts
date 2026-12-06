import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ItemForm, type ItemFormProps } from "@/app/ui/item-form/item-form";
import { focusFromQuery, prefillFromQuery } from "./prefill";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));

const stay = { type: "stay", city: "Hong Kong", checkIn: "2027-01-16", checkOut: "2027-01-27", booked: "no" };

describe("what the Add page takes from the link", () => {
  it("a stay for these nights keeps the city and both dates, and ignores booked until drafts exist", () => {
    expect(prefillFromQuery(stay)).toEqual({
      type: "stay",
      fields: { place: "Hong Kong", checkInDate: "2027-01-16", checkOutDate: "2027-01-27" },
      seats: [],
      visibility: "everyone",
      visibleToUserIds: [],
      showAsBusy: false,
    });
  });

  it("add a flight selects Flight and fills nothing else", () => {
    expect(prefillFromQuery({ type: "flight" })).toMatchObject({ type: "flight", fields: {} });
  });

  it("a transfer keeps both places and the date", () => {
    expect(prefillFromQuery({ type: "transfer", from: "Hong Kong", to: "Shenzhen", date: "2026-12-06" })).toEqual({
      type: "transfer",
      fields: { from: "Hong Kong", to: "Shenzhen", date: "2026-12-06" },
      seats: [],
      visibility: "everyone",
      visibleToUserIds: [],
      showAsBusy: false,
    });
  });

  it("a flight keeps both places and the date", () => {
    expect(prefillFromQuery({ type: "flight", from: "Hong Kong", to: "Shenzhen", date: "2026-12-06" })?.fields).toEqual({ from: "Hong Kong", to: "Shenzhen", date: "2026-12-06" });
  });

  it("drops a route that is not real text or a real date", () => {
    expect(prefillFromQuery({ type: "transfer", from: "", to: "x".repeat(121), date: "2026-02-30" })?.fields).toEqual({});
    expect(prefillFromQuery({ type: "transfer", from: ["a", "b"], date: "tomorrow" })?.fields).toEqual({});
  });

  it("a stay and a plan ignore the route fields", () => {
    expect(prefillFromQuery({ type: "stay", from: "Hong Kong", to: "Shenzhen", date: "2026-12-06" })?.fields).toEqual({});
    expect(prefillFromQuery({ type: "plan", from: "Hong Kong", to: "Shenzhen" })?.fields).toEqual({});
  });

  it("no query means no prefill", () => {
    expect(prefillFromQuery({})).toBeUndefined();
  });

  it("drops anything that is not a real value instead of putting it in the form", () => {
    expect(prefillFromQuery({ type: "stay", city: "", checkIn: "2027-02-30", checkOut: "soon" })?.fields).toEqual({});
    expect(prefillFromQuery({ type: "hotel", city: "Hong Kong" })).toBeUndefined();
    expect(prefillFromQuery({ type: "stay", city: "x".repeat(121) })?.fields).toEqual({});
    expect(prefillFromQuery({ type: ["stay", "plan"], city: ["a", "b"] })).toBeUndefined();
  });

  it("only a stay takes the check-in and check-out dates", () => {
    expect(prefillFromQuery({ type: "plan", checkIn: "2027-01-16", checkOut: "2027-01-17" })?.fields).toEqual({});
  });

  it("a day room keeps the city, the day and the window's times (WP-59)", () => {
    expect(prefillFromQuery({ type: "stay", city: "Tokyo", checkIn: "2026-12-15", checkOut: "2026-12-15", start: "11:00", end: "19:55" })?.fields).toEqual({
      place: "Tokyo",
      checkInDate: "2026-12-15",
      checkOutDate: "2026-12-15",
      checkInTime: "11:00",
      checkOutTime: "19:55",
    });
  });

  it("a plan in the window keeps the city, the day and the start time (WP-59)", () => {
    expect(prefillFromQuery({ type: "plan", city: "Tokyo", date: "2026-12-15", start: "11:00" })?.fields).toEqual({ place: "Tokyo", date: "2026-12-15", starts: "11:00" });
  });

  it("drops a time that is not a real clock time", () => {
    expect(prefillFromQuery({ type: "plan", date: "2026-12-15", start: "25:00" })?.fields).toEqual({ date: "2026-12-15" });
    expect(prefillFromQuery({ type: "stay", start: "7pm", end: "19:5" })?.fields).toEqual({});
  });
});

describe("the field to focus on the Add page", () => {
  it("takes only the names the form knows", () => {
    expect(focusFromQuery({ focus: "departs" })).toBe("departs");
    expect(focusFromQuery({ focus: "flightNumber" })).toBe("flightNumber");
    expect(focusFromQuery({ focus: "notes" })).toBeUndefined();
    expect(focusFromQuery({ focus: ["departs", "date"] })).toBeUndefined();
    expect(focusFromQuery({})).toBeUndefined();
  });
});

const hint: ItemFormProps["hint"] = async () => ({ status: "empty" });

describe("the form with that prefill", () => {
  const html = renderToStaticMarkup(
    createElement(ItemForm, {
      tripId: "00000000-0000-4000-8300-000000000001",
      travelers: [],
      members: [],
      initial: prefillFromQuery(stay),
      action: async (prev) => prev,
      hint,
      canChangeSharing: false,
      backHref: "/",
    }),
  );

  const routeHtml = renderToStaticMarkup(
    createElement(ItemForm, {
      tripId: "00000000-0000-4000-8300-000000000001",
      travelers: [],
      members: [],
      initial: prefillFromQuery({ type: "transfer", from: "Hong Kong", to: "Shenzhen", date: "2026-12-06" }),
      action: async (prev) => prev,
      hint,
      canChangeSharing: false,
      backHref: "/",
    }),
  );

  it("opens on Transfer with both places and the date filled in", () => {
    expect(routeHtml).toMatch(/<input[^>]*name="type"[^>]*checked=""[^>]*value="transfer"/);
    expect(routeHtml).toMatch(/<input[^>]*name="from"[^>]*value="Hong Kong"/);
    expect(routeHtml).toMatch(/<input[^>]*name="to"[^>]*value="Shenzhen"/);
    expect(routeHtml).toMatch(/<input[^>]*name="date"[^>]*value="2026-12-06"/);
  });

  it("opens on Stay with Hong Kong and both dates filled in", () => {
    expect(html).toMatch(/<input[^>]*name="type"[^>]*checked=""[^>]*value="stay"/);
    expect(html).toMatch(/<input[^>]*name="place"[^>]*value="Hong Kong"/);
    expect(html).toMatch(/<input[^>]*name="checkInDate"[^>]*value="2027-01-16"/);
    expect(html).toMatch(/<input[^>]*name="checkOutDate"[^>]*value="2027-01-27"/);
  });
});
