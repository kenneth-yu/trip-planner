import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/server/db/schema";
import { TRIP_ID, USERS } from "@/fixtures/december-trip";
import { kenny, testContext } from "@/server/testing";
import { createTrip, getTripView } from "@/server/services/trip-service";
import type { ServiceContext } from "@/server/services/context";
import { readFileSync } from "node:fs";
import path from "node:path";
import { connectGmailSync } from "@/server/services/gmail-sync-service";
import { pauseGmailSync } from "@/server/services/gmail-sync";
import ImportPage, { metadata } from "./page";

const world = vi.hoisted(() => {
  const holder: { ctx: ServiceContext | null; canEdit: boolean; google: boolean; items: boolean } = { ctx: null, canEdit: true, google: true, items: true };
  return { holder };
});

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/server/app-context", () => ({ appUrl: () => "https://trips.test" }));
vi.mock("@/server/web", () => ({
  loadTripPage: async () => {
    if (!world.holder.ctx) throw new Error("no test context");
    const view = await getTripView(world.holder.ctx, TRIP_ID, kenny);
    return { ctx: world.holder.ctx, user: { id: USERS.kenny.id }, requester: kenny, view: { ...view, items: world.holder.items ? view.items : [], permissions: { ...view.permissions, canEdit: world.holder.canEdit } } };
  },
}));
vi.mock("@/server/google/import-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/google/import-guard")>()),
  importOAuthConfig: () => (world.holder.google ? { clientId: "c", clientSecret: "s", redirectUri: "https://trips.test/api/google/import/callback" } : null),
}));

async function page(query: Record<string, string> = {}) {
  return renderToStaticMarkup(await ImportPage({ params: Promise.resolve({ tripId: TRIP_ID }), searchParams: Promise.resolve(query) }));
}

function formOf(html: string, label: string): string {
  return html.match(new RegExp(`<form[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? "";
}

beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

beforeEach(async () => {
  world.holder.ctx = (await testContext({ withItems: true })).ctx;
  world.holder.canEdit = true;
  world.holder.google = true;
  world.holder.items = true;
});

describe("the import page", () => {
  it("is Bring in bookings, in order: paste, a file, a calendar link, then Google Calendar", async () => {
    const html = await page();
    const at = (text: string) => {
      const i = html.indexOf(text);
      expect(i, text).toBeGreaterThan(-1);
      return i;
    };
    expect(at("Bring in bookings")).toBeLessThan(at("Paste a booking email or message"));
    expect(at("Paste a booking email or message")).toBeLessThan(at("Or choose a file (.eml or .ics)"));
    expect(at("Or choose a file (.eml or .ics)")).toBeLessThan(at("Calendar link"));
    expect(at("Calendar link")).toBeLessThan(at(`href="/trips/${TRIP_ID}/import/google"`));
    expect(html).toContain("Pick calendars and dates. Read only.");
  });

  it("has one filled button, Find bookings, and quiet buttons for a file, a link and Gmail sync", async () => {
    const buttons = [...(await page()).matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map((m) => ({ quiet: /class="quiet"/.test(m[1]), text: m[2] }));
    expect(buttons).toEqual([
      { quiet: false, text: "Find bookings" },
      { quiet: true, text: "Import file" },
      { quiet: true, text: "Import link" },
      { quiet: true, text: "Keep in sync with Gmail" },
    ]);
  });

  it("pastes into a plain textarea posted to the email route, and never reads the clipboard", async () => {
    const html = await page();
    expect(formOf(html, "Paste a booking")).toContain(`action="/trips/${TRIP_ID}/import/email"`);
    expect(html).toMatch(/<textarea[^>]*name="text"/);
    expect(html).toContain("Have a screenshot? Copy its text with Live Text (iPhone) or Lens (Android), then paste it here.");
    expect(html).toContain("We read the booking details and keep nothing else.");
    expect(html).toContain("up to 2\u00a0MB.");
    const source = readFileSync(path.join(import.meta.dirname, "import-form.tsx"), "utf8");
    expect(source).not.toContain("clipboard");
  });

  it("has one picker for .eml and .ics posted to the email route, and the link posted to the .ics route", async () => {
    const html = await page();
    expect(html).toContain('accept=".eml,.ics,message/rfc822,text/calendar"');
    expect(html.match(/type="file"/g)).toHaveLength(1);
    expect(formOf(html, "File or link import")).toContain(`action="/trips/${TRIP_ID}/import/email"`);
    expect(html).toMatch(new RegExp(`<button[^>]*formAction="/trips/${TRIP_ID}/import/ics"[^>]*>Import link</button>`, "i"));
  });

  it("has no title of its own, so the trip layout's title applies", () => {
    expect(metadata.title).toBeUndefined();
  });

  it("without Google configured, the row is not there", async () => {
    world.holder.google = false;
    const html = await page();
    expect(html).not.toContain("/import/google");
    expect(html).not.toContain("Pick calendars and dates. Read only.");
    expect(html).toContain("Or choose a file (.eml or .ics)");
  });

  it("asks for the dates once, closed under Only these dates, prefilled around the trip", async () => {
    const html = await page();
    expect(html.match(/name="from"/g)).toHaveLength(1);
    expect(html).toMatch(/<details[^>]*><summary class="[^"]*summaryRow[^"]*">Only these dates<\/summary>/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toContain('name="from" value="2026-11-30"');
    expect(html).toContain("Calendar events outside these dates are left out. Emails keep their own dates.");
  });

  it("leaves the dates empty on a trip with none, with the other hint", async () => {
    world.holder.items = false;
    const html = await page();
    expect(html).toContain('name="from" value=""');
    expect(html).toContain("Leave empty to bring in every calendar event.");
  });

  it("offers the link form, because its per person rate limit rule exists", async () => {
    expect(await page()).toContain("Calendar link");
  });

  it("is a 404 for someone who cannot edit, so a viewer never sees the paste section", async () => {
    world.holder.canEdit = false;
    await expect(page()).rejects.toThrow("notFound");
  });

  it("shows the problem for a known code and ignores an unknown one", async () => {
    expect(await page({ problem: "from_after_to" })).toContain("The From date is after the To date.");
    expect(await page({ problem: "unreadable" })).toContain("That could not be read as an email. Paste the booking text instead.");
    expect(await page({ problem: "<script>" })).not.toContain('role="alert"');
  });

  it("says when nothing was found, with a link to add it by hand", async () => {
    const html = await page({ problem: "no_bookings" });
    expect(html).toMatch(new RegExp(`role="alert"[^>]*>We found no bookings to add in that\\. <a[^>]*href="/trips/${TRIP_ID}/add"[^>]*>Add it by hand</a>`));
  });
});

describe("the Gmail section", () => {
  const ctx = () => {
    if (!world.holder.ctx) throw new Error("no test context");
    return world.holder.ctx;
  };

  it("sits after the file and link, before Google Calendar, is off with a quiet button, and says only the person sees what it finds", async () => {
    const html = await page();
    expect(html.indexOf("Bookings from Gmail")).toBeGreaterThan(html.indexOf("Calendar link"));
    expect(html.indexOf("Bookings from Gmail")).toBeLessThan(html.indexOf(`href="/trips/${TRIP_ID}/import/google"`));
    expect(html).toContain("Seecha can read only those, for this trip&#x27;s dates");
    expect(html).toContain("Read only. Only you see what it finds until you add it. You can stop it any time.");
    expect(html).not.toContain("Check now");
  });

  it("is on with Check now, Stop syncing this trip and Disconnect Gmail sync, and never shows an email", async () => {
    await connectGmailSync(ctx(), TRIP_ID, kenny, "refresh-token-page");
    const html = await page();
    expect(html).toContain("Keeping this trip in sync with Gmail bookings. Not checked yet.");
    for (const text of ["Check now", "Stop syncing this trip", "Disconnect Gmail sync"]) expect(html).toMatch(new RegExp(`<button[^>]*class="quiet"[^>]*>${text}</button>`));
    expect(html).not.toContain("Keep in sync with Gmail</button>");
    expect(html).not.toMatch(/@[a-z]+\.(com|test)/);
  });

  it("is paused with a Connect again link that asks Google again", async () => {
    await connectGmailSync(ctx(), TRIP_ID, kenny, "refresh-token-page");
    await pauseGmailSync(ctx(), USERS.kenny.id);
    const html = await page();
    expect(html).toContain("so syncing is paused. Connect again to keep it going.");
    expect(html).toContain(`href="/api/google/import/connect?trip=${TRIP_ID}&amp;mode=sync"`);
    expect(html).not.toContain("Check now");
    expect(html).toMatch(/<button[^>]*class="quiet"[^>]*>Disconnect Gmail sync<\/button>/);
  });

  it("offers Disconnect on a trip that is not syncing while another trip keeps the connection, and not without a connection", async () => {
    expect(await page()).not.toContain("Disconnect Gmail sync");
    const second = await createTrip(ctx(), { id: USERS.kenny.id, name: USERS.kenny.name }, "Lisbon");
    await connectGmailSync(ctx(), second, kenny, "refresh-token-page");
    const html = await page();
    expect(html).toContain("Keep in sync with Gmail</button>");
    expect(html).toMatch(/<button[^>]*class="quiet"[^>]*>Disconnect Gmail sync<\/button>/);
  });

  it("asks for a flight or stay first on a trip with no dates", async () => {
    world.holder.items = false;
    await ctx().db.delete(schema.items).where(eq(schema.items.tripId, TRIP_ID));
    const html = await page();
    expect(html).toContain("Add a flight or stay first, so Seecha knows which dates to look at.");
    expect(html).not.toContain("Keep in sync with Gmail");
  });

  it("is not there without Google configured", async () => {
    world.holder.google = false;
    expect(await page()).not.toContain("Bookings from Gmail");
  });

  it("says why connecting did not work, and ignores an unknown code", async () => {
    expect(await page({ gmail: "declined" })).toContain("Google was not connected, so Gmail sync is off.");
    expect(await page({ gmail: "expired" })).toContain("That took a while, so Google&#x27;s permission ran out. Try again.");
    expect(await page({ gmail: "failed" })).toContain("Google did not answer. Try again in a few minutes.");
    expect(await page({ gmail: "<script>" })).not.toContain('role="alert"');
  });
});
