import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TRIP_ID } from "@/fixtures/december-trip";
import TripLayout, { generateMetadata } from "./layout";

interface Fresh {
  fresh: number;
  freshIsUrgent: boolean;
}

const state: { waiting: number; counts: Fresh | null } = vi.hoisted(() => ({ waiting: 0, counts: null }));

vi.mock("next/navigation", () => ({ usePathname: () => `/trips/${TRIP_ID}` }));
vi.mock("@/server/services/attention-service", () => ({ loadAttentionCounts: async () => state.counts }));
vi.mock("@/app/invite/joined-notice", () => ({ JoinedNotice: () => null }));
vi.mock("@/server/services/inbox-service", () => ({ countWaiting: async () => state.waiting }));
vi.mock("@/server/web", async () => {
  const { projectTrip: project } = await import("@/domain/visibility/project");
  const { buildFixtureTrip: build, USERS: users } = await import("@/fixtures/december-trip");
  return {
    loadTripPage: async () => ({
      ctx: { now: () => new Date("2026-12-04T12:00:00Z") },
      user: users.kenny,
      requester: { kind: "member", userId: users.kenny.id, homeZone: "America/New_York" },
      view: project(build(), { kind: "member", userId: users.kenny.id, homeZone: "America/New_York" }),
    }),
    syncGmailAfterOpen: () => undefined,
  };
});

async function render(waiting: number, counts: Fresh | null = null): Promise<string> {
  state.waiting = waiting;
  state.counts = counts;
  const page = await TripLayout({ children: null, params: Promise.resolve({ tripId: TRIP_ID }) });
  return renderToStaticMarkup(createElement("div", null, page));
}

describe("trip layout", () => {
  it("puts Your trips, linked to the home page, above the trip name", async () => {
    const html = await render(0);
    expect(html).toContain('href="/"');
    expect(html.indexOf("Your trips")).toBeGreaterThan(-1);
    expect(html.indexOf("Your trips")).toBeLessThan(html.indexOf("<h1"));
    expect(html.indexOf("<h1")).toBeLessThan(html.indexOf("<nav"));
  });

  it("starts the back link with the 24 px mark and the word seecha, both hidden from its accessible name", async () => {
    const html = await render(0);
    const link = /<a [^>]*href="\/"[^>]*>(.*?)<\/a>/.exec(html)?.[1] ?? "";
    expect(link).toMatch(/^<span aria-hidden="true" class="[^"]*"><picture[^>]*><source srcSet="\/mark-dark.svg" media="\(prefers-color-scheme: dark\)"\/><img src="\/icon.svg" alt="" width="24" height="24"\/><\/picture><span class="[^"]*">seecha<\/span><\/span>Your trips$/);
  });

  it("shows the inbox count in the nav only while entries wait", async () => {
    expect(await render(3)).toContain("Inbox (3)");
    expect(await render(0)).not.toContain("Inbox");
  });

  it("titles every trip page with the trip's name, which the root template turns into {name} · Seecha", async () => {
    expect(await generateMetadata({ params: Promise.resolve({ tripId: TRIP_ID }) })).toEqual({ title: "Asia, December 2026" });
  });

  it("puts the new count on Deadlines when the person has things they have not seen, and nothing otherwise", async () => {
    expect(await render(0, { fresh: 4, freshIsUrgent: false })).toContain('aria-label="Deadlines, 4 new"');
    expect(await render(0, { fresh: 0, freshIsUrgent: false })).not.toContain("Deadlines, ");
    expect(await render(0, null)).not.toContain("Deadlines, ");
  });
});
