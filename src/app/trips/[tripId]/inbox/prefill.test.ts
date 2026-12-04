import { describe, expect, it } from "vitest";
import { fixture, TRAVELERS, TRIP_ID } from "@/fixtures/december-trip";
import { present } from "@/testing/present";
import { entriesOfValues } from "@/domain/import/item-form";
import type { CalendarEvent } from "@/domain/import/calendar-event";
import { jacob, kenny, testContext } from "@/server/testing";
import { decideEdited, importCalendarEvents, listInbox } from "@/server/services/inbox-service";
import { getTripView, requireAggregate } from "@/server/services/trip-service";
import { proposalToFormValues } from "./prefill";

const events: CalendarEvent[] = fixture.calendarEvents;

describe("WP-69: the inbox edit form for a code someone else imported", () => {
  it("names the kept code instead of an empty field, and approving keeps the code for its owner only", async () => {
    const { ctx } = await testContext({ withItems: false });
    await importCalendarEvents(ctx, TRIP_ID, jacob, [{ ...events[0], description: "Confirmation: ZZTOP99 seat 12A." }], { source: "google_calendar", label: "Jacob", travelerIds: [TRAVELERS.jacob] });
    const [theirs] = await listInbox(ctx, TRIP_ID, kenny);
    expect(JSON.stringify(theirs)).not.toContain("ZZTOP99");
    const view = await getTripView(ctx, TRIP_ID, kenny);
    const values = proposalToFormValues(theirs.proposed, theirs.id, TRIP_ID, view.travelers, theirs.kept);
    expect(values.kept?.lines.length).toBeGreaterThan(0);
    expect(values.fields.confirmationCode).toBeUndefined();
    expect(JSON.stringify(values)).not.toContain("ZZTOP99");
    const result = await decideEdited(ctx, TRIP_ID, theirs.id, kenny, "add", entriesOfValues(values));
    expect(result.ok).toBe(true);
    const saved = present((await requireAggregate(ctx.db, TRIP_ID)).items[0]);
    expect(saved.private.some((p) => p.confirmationCode === "ZZTOP99")).toBe(true);
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, kenny))).not.toContain("ZZTOP99");
    expect(JSON.stringify(await getTripView(ctx, TRIP_ID, jacob))).toContain("ZZTOP99");
  });
});
