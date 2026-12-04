import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRIP_ID } from "@/fixtures/december-trip";
import { TripNav } from "./nav";

const nav = vi.hoisted(() => ({ path: "" }));

vi.mock("next/navigation", () => ({ usePathname: () => nav.path }));

interface Who {
  canEdit?: boolean;
  canManageSharing?: boolean;
  inboxCount?: number;
  fresh?: number;
  freshIsUrgent?: boolean;
}

const render = ({ canEdit = false, canManageSharing = false, inboxCount = 0, fresh = 0, freshIsUrgent = false }: Who = {}) =>
  renderToStaticMarkup(createElement(TripNav, { tripId: TRIP_ID, canEdit, canManageSharing, inboxCount, fresh, freshIsUrgent }));

const labels = (part: string) => [...part.matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((m) => m[1]);

describe("trip nav", () => {
  beforeEach(() => {
    nav.path = `/trips/${TRIP_ID}/add`;
  });

  it("is a nav named Trip", () => {
    expect(render()).toMatch(/^<nav class="[^"]*" aria-label="Trip">/);
  });

  it("lists Trip, Ideas, Add, Deadlines for editors, in that order, then More", () => {
    const html = render({ canEdit: true });
    const primary = html.slice(0, html.indexOf("<details"));
    expect(labels(primary)).toEqual(["Trip", "Ideas", "Add", "Deadlines"]);
    expect(html).toContain("<summary>More</summary>");
  });

  it("gives viewers Trip, Ideas and Deadlines, with no Add, Inbox or Share", () => {
    const html = render({ canEdit: false, inboxCount: 3 });
    const primary = html.slice(0, html.indexOf("<details"));
    expect(labels(primary)).toEqual(["Trip", "Ideas", "Deadlines"]);
    expect(html).not.toContain("/add");
    expect(html).not.toContain("/inbox");
    expect(html).not.toContain("/share");
  });

  it("shows Inbox with its count only for editors, and only while entries wait", () => {
    const withEntries = render({ canEdit: true, inboxCount: 3 });
    const primary = withEntries.slice(0, withEntries.indexOf("<details"));
    expect(labels(primary)).toEqual(["Trip", "Ideas", "Add", "Deadlines", "Inbox (3)"]);
    expect(render({ canEdit: true, inboxCount: 0 })).not.toContain("Inbox");
    expect(render({ canEdit: true, inboxCount: 0 })).not.toContain("(0)");
    expect(render({ canEdit: true, inboxCount: 3 })).not.toContain("Review inbox");
  });

  it("marks More and names Inbox in it while entries wait, for the phone widths where Inbox sits under More", () => {
    const summary = (html: string) => html.slice(html.indexOf("<summary"), html.indexOf("</summary>") + 10);
    expect(summary(render({ canEdit: true, inboxCount: 3 }))).toMatch(/^<summary data-inbox="">More<span class="[^"]*">, Inbox \(3\)<\/span><\/summary>$/);
    expect(summary(render({ canEdit: true, inboxCount: 0 }))).toBe("<summary>More</summary>");
    expect(summary(render({ canEdit: false, inboxCount: 3 }))).toBe("<summary>More</summary>");
  });

  it("puts a small count on Deadlines only while something is new, named for screen readers", () => {
    const html = render({ canEdit: true, fresh: 3 });
    const link = html.slice(html.indexOf(`href="/trips/${TRIP_ID}/deadlines"`) - 40, html.indexOf("</a>", html.indexOf("/deadlines")) + 4);
    expect(link).toContain('aria-label="Deadlines, 3 new"');
    expect(link).toMatch(/Deadlines <span aria-hidden="true" class="[^"]*">3<\/span>/);
    const none = render({ canEdit: true, fresh: 0 });
    expect(none).not.toContain("Deadlines,");
    expect(none).not.toContain("<span");
    expect(none).not.toContain(">0<");
  });

  it("says the same number in the name as on the pill, and 9+ beyond that", () => {
    const html = render({ fresh: 9 });
    expect(html).toContain('aria-label="Deadlines, 9 new"');
    expect(html).toContain(">9</span>");
    const many = render({ fresh: 14 });
    expect(many).toContain('aria-label="Deadlines, 9+ new"');
    expect(many).toContain(">9+</span>");
    expect(render({ fresh: 250 })).toContain('aria-label="Deadlines, 9+ new"');
  });

  it("uses the warning tint on the count only when a new thing is due within 3 days", () => {
    const calm = render({ fresh: 2, freshIsUrgent: false });
    const urgent = render({ fresh: 2, freshIsUrgent: true });
    const classOf = (html: string) => html.match(/<span aria-hidden="true" class="([^"]*)">2<\/span>/)?.[1] ?? "";
    expect(classOf(calm).split(" ")).toHaveLength(1);
    expect(classOf(urgent).split(" ")).toHaveLength(2);
  });

  it("holds Activity and Connect under More, and Share only for the owner, last", () => {
    const editor = render({ canEdit: true });
    const more = editor.slice(editor.indexOf("<details"));
    expect(labels(more)).toEqual(["Activity", "Connect"]);
    const owner = render({ canEdit: true, canManageSharing: true });
    expect(labels(owner.slice(owner.indexOf("<details")))).toEqual(["Activity", "Connect", "Share"]);
  });

  it("repeats Inbox first in More, for phones too narrow to hold it in the row", () => {
    const html = render({ canEdit: true, inboxCount: 3 });
    expect(labels(html.slice(html.indexOf("<details")))).toEqual(["Inbox (3)", "Activity", "Connect"]);
    expect(labels(html.slice(html.indexOf("<details")))).not.toContain("Inbox (0)");
    const none = render({ canEdit: true });
    expect(labels(none.slice(none.indexOf("<details")))).toEqual(["Activity", "Connect"]);
  });

  it("marks the active link current", () => {
    nav.path = `/trips/${TRIP_ID}/ideas`;
    expect(render()).toContain(`<a aria-current="page" href="/trips/${TRIP_ID}/ideas">Ideas</a>`);
    nav.path = `/trips/${TRIP_ID}`;
    expect(render()).toContain(`<a aria-current="page" href="/trips/${TRIP_ID}">Trip</a>`);
  });

  it("marks More current when the page is one of its links", () => {
    nav.path = `/trips/${TRIP_ID}/connect`;
    const html = render();
    expect(html).toContain('<summary aria-current="page">More</summary>');
    expect(html).toContain(`<a aria-current="page" href="/trips/${TRIP_ID}/connect">Connect</a>`);
    nav.path = `/trips/${TRIP_ID}`;
    expect(render()).toContain("<summary>More</summary>");
  });
});
