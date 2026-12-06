import { present } from "@/testing/present";
import { describe, expect, it } from "vitest";
import { buildFixtureTrip, byFlight, fixtureItem, TRAVELERS, USERS, TRIP_ID } from "@/fixtures/december-trip";
import { fromLocal } from "../time/format";
import type { Item, Requester, TripAggregate } from "../types";
import { AccessDenied, assertCanEditItem, codeAccessOf, keptCodes, oneRowPerTraveler, privateAfterLeaving, projectTrip, restorableCodes } from "./project";

const NY = "America/New_York";
const VIEWER = { id: "user-mom", name: "Mom" };
const owner: Requester = { kind: "member", userId: USERS.kenny.id, homeZone: NY };
const editor: Requester = { kind: "member", userId: USERS.jacob.id, homeZone: NY };
const viewer: Requester = { kind: "member", userId: VIEWER.id, homeZone: NY };
const link: Requester = { kind: "link", homeZone: "Europe/London" };

function tripWithViewer(): TripAggregate {
  const t = buildFixtureTrip();
  t.memberships.push({ tripId: TRIP_ID, userId: VIEWER.id, role: "viewer" });
  return t;
}

function surprise(overrides: Partial<Item>): Item {
  const base = present(buildFixtureTrip().items.find((i) => i.type === "plan"));
  return {
    ...base,
    id: "item-surprise",
    title: "Birthday dinner for Kenny at Sukiyabashi",
    start: fromLocal("2026-12-03T19:00", "Asia/Tokyo"),
    end: fromLocal("2026-12-03T21:00", "Asia/Tokyo"),
    location: { name: "Sukiyabashi", city: "Tokyo" },
    createdBy: USERS.jacob.id,
    updatedBy: USERS.jacob.id,
    visibility: "only_me",
    private: [{ travelerId: null, confirmationCode: "SECRET_DINNER", phone: "+81 3 0000 0000" }],
    deadlines: [],
    ...overrides,
  };
}

const json = (x: unknown) => JSON.stringify(x);

describe("projectTrip: sensitive fields", () => {
  it("owner and editor see every seat", () => {
    for (const r of [owner, editor]) {
      const nh147 = present(projectTrip(tripWithViewer(), r).items.find((i) => i.flight?.flightNumber === "NH147"));
      expect(nh147.private.map((p) => p.seat).sort()).toEqual(["41D", "41F"]);
    }
  });

  it.each([
    ["invited viewer", viewer],
    ["view link visitor", link],
  ])("%s never receives codes, seats or prices anywhere in the payload", (_name, r) => {
    const agg = tripWithViewer();
    fixtureItem(agg, byFlight("CX562")).private.push({ travelerId: null, price: { amount: "1276.45", currency: "USD" }, bookingReference: "PLACEHOLDER_C" });
    const out = json(projectTrip(agg, r));
    for (const secret of ["PLACEHOLDER_A", "PLACEHOLDER_B", "PLACEHOLDER_C", "41F", "41D", "1276.45"]) {
      expect(out).not.toContain(secret);
    }
  });

  it("view link visitors receive no check flags, members do", () => {
    const agg = tripWithViewer();
    fixtureItem(agg, byFlight("CX562")).flags = ["Check where this is"];
    expect(projectTrip(agg, link).items.flatMap((i) => i.flags)).toEqual([]);
    expect(json(projectTrip(agg, link))).not.toContain("Check where this is");
    expect(projectTrip(agg, owner).items.flatMap((i) => i.flags)).toEqual(["Check where this is"]);
  });

  it.each([
    ["invited viewer", viewer],
    ["view link visitor", link],
  ])("%s never receives item notes, owners and editors do", (_name, r) => {
    const agg = tripWithViewer();
    fixtureItem(agg, byFlight("CX562")).notes = "Gate code NOTE_CANARY";
    expect(json(projectTrip(agg, r))).not.toContain("NOTE_CANARY");
    for (const who of [owner, editor]) expect(json(projectTrip(agg, who))).toContain("NOTE_CANARY");
  });

  it("link visitors do not receive user ids", () => {
    const out = json(projectTrip(tripWithViewer(), link));
    for (const id of [USERS.kenny.id, USERS.jacob.id, VIEWER.id]) expect(out).not.toContain(id);
  });
});

describe("projectTrip: who is on what, for view link visitors (WP-68 owner decision)", () => {
  it("never tells a view link visitor which traveler is on which item", () => {
    const agg = tripWithViewer();
    fixtureItem(agg, byFlight("CX562")).travelerIds = [TRAVELERS.jacob];
    const out = projectTrip(agg, link);
    expect(out.items.every((i) => i.travelerIds.length === 0)).toBe(true);
  });

  it("still tells members, so their own view can split", () => {
    const agg = tripWithViewer();
    fixtureItem(agg, byFlight("CX562")).travelerIds = [TRAVELERS.jacob];
    expect(present(projectTrip(agg, viewer).items.find((i) => i.flight?.flightNumber === "CX562")).travelerIds).toEqual([TRAVELERS.jacob]);
  });
});

describe("projectTrip: hidden items", () => {
  it("an only-me item created by an editor is invisible to the owner, including counts", () => {
    const agg = tripWithViewer();
    agg.items.push(surprise({}));
    const view = projectTrip(agg, owner);
    expect(view.items).toHaveLength(agg.items.length - 1);
    expect(view.busy).toHaveLength(0);
    expect(json(view)).not.toMatch(/Sukiyabashi|Birthday|SECRET_DINNER|item-surprise/);
  });

  it("the creator sees their own hidden item", () => {
    const agg = tripWithViewer();
    agg.items.push(surprise({}));
    expect(projectTrip(agg, editor).items.some((i) => i.id === "item-surprise")).toBe(true);
  });

  it("a busy item shows only as Busy, with no title, place, id or details", () => {
    const agg = tripWithViewer();
    agg.items.push(surprise({ showAsBusy: true }));
    expect(projectTrip(agg, link).busy).toEqual([]);
    for (const r of [owner, viewer]) {
      const view = projectTrip(agg, r);
      expect(view.busy).toHaveLength(1);
      expect(Object.keys(view.busy[0]).sort()).toEqual(["end", "key", "start"]);
      expect(json(view)).not.toMatch(/Sukiyabashi|Birthday|SECRET_DINNER|item-surprise/);
    }
  });

  it("identical hidden busy items collapse to one block, so their number stays private", () => {
    const agg = tripWithViewer();
    agg.items.push(surprise({ id: "item-a", showAsBusy: true }), surprise({ id: "item-b", showAsBusy: true }));
    for (const r of [owner, viewer]) expect(projectTrip(agg, r).busy).toHaveLength(1);
  });

  it("overlapping, nested and touching hidden intervals become one block, so their number stays private", () => {
    const at = (h: number) => fromLocal(`2026-12-03T${String(h).padStart(2, "0")}:00`, "America/New_York");
    const hidden = (id: string, from: number, to: number) => surprise({ id, showAsBusy: true, start: at(from), end: at(to) });
    const one = tripWithViewer();
    one.items.push(hidden("item-x", 10, 15));
    const many = tripWithViewer();
    many.items.push(hidden("item-a", 10, 12), hidden("item-b", 11, 13), hidden("item-c", 11, 12), hidden("item-d", 13, 15));
    const apart = tripWithViewer();
    apart.items.push(hidden("item-e", 10, 11), hidden("item-f", 12, 13));
    expect(projectTrip(many, owner).busy.map((b) => [b.start.at, b.end.at])).toEqual(projectTrip(one, owner).busy.map((b) => [b.start.at, b.end.at]));
    expect(projectTrip(apart, owner).busy).toHaveLength(2);
  });

  it("a view link visitor gets no busy blocks at all", () => {
    const agg = tripWithViewer();
    agg.items.push(surprise({ showAsBusy: true }));
    expect(projectTrip(agg, link).busy).toEqual([]);
  });

  it("a busy block is placed in the zone the viewer is in, not the hidden item's zone", () => {
    const agg = tripWithViewer();
    agg.items.push(surprise({ showAsBusy: true, start: fromLocal("2026-12-03T19:00", "Asia/Seoul"), end: fromLocal("2026-12-03T21:00", "Asia/Seoul") }));
    const view = projectTrip(agg, owner);
    expect(view.busy.map((b) => [b.start.zone, b.end.zone]).flat()).not.toContain("Asia/Seoul");
  });

  it("specific people: chosen members see it, others do not", () => {
    const agg = tripWithViewer();
    agg.items.push(surprise({ visibility: "specific", visibleToUserIds: [VIEWER.id] }));
    expect(projectTrip(agg, viewer).items.some((i) => i.id === "item-surprise")).toBe(true);
    expect(projectTrip(agg, owner).items.some((i) => i.id === "item-surprise")).toBe(false);
    expect(projectTrip(agg, link).items.some((i) => i.id === "item-surprise")).toBe(false);
  });

  it("only the creator learns who an item is shared with", () => {
    const agg = tripWithViewer();
    agg.items.push(surprise({ visibility: "specific", visibleToUserIds: [VIEWER.id] }));
    expect(present(projectTrip(agg, viewer).items.find((i) => i.id === "item-surprise")).visibleToUserIds).toEqual([]);
    expect(present(projectTrip(agg, editor).items.find((i) => i.id === "item-surprise")).visibleToUserIds).toEqual([VIEWER.id]);
  });

  it("the owner cannot edit an item hidden from them", () => {
    const agg = tripWithViewer();
    const hidden = surprise({});
    agg.items.push(hidden);
    expect(() => assertCanEditItem(agg, owner, hidden)).toThrow(AccessDenied);
    expect(() => assertCanEditItem(agg, editor, hidden)).not.toThrow();
  });
});

describe("projectTrip: deadlines switches", () => {
  const hasDeadlines = (agg: TripAggregate, r: Requester) =>
    projectTrip(agg, r).items.some((i) => i.deadlines.length > 0);

  it("editors always see deadlines", () => {
    expect(hasDeadlines(tripWithViewer(), editor)).toBe(true);
  });

  it("invited viewers see deadlines only when the owner allows it", () => {
    const agg = tripWithViewer();
    expect(hasDeadlines(agg, viewer)).toBe(false);
    agg.trip.viewersSeeDeadlines = true;
    expect(hasDeadlines(agg, viewer)).toBe(true);
    expect(hasDeadlines(agg, link)).toBe(false);
  });

  it("the view link has its own switch", () => {
    const agg = tripWithViewer();
    agg.shareLink = { enabled: true, showsDeadlines: true };
    expect(hasDeadlines(agg, link)).toBe(true);
    expect(hasDeadlines(agg, viewer)).toBe(false);
  });

  it("a link visitor who sees deadlines never receives the id of the person who confirmed one", () => {
    const agg = tripWithViewer();
    agg.shareLink = { enabled: true, showsDeadlines: true };
    const confirmed = present(agg.items.flatMap((i) => i.deadlines).find((d) => d.confirmedBy === USERS.kenny.id));
    const out = json(projectTrip(agg, link));
    expect(out).not.toContain(USERS.kenny.id);
    const view = projectTrip(agg, link);
    expect(present(view.items.flatMap((i) => i.deadlines).find((d) => d.id === confirmed.id)).confirmed).toBe(true);
  });
});

describe("projectTrip: access", () => {
  it("rejects non members and disabled links", () => {
    const agg = tripWithViewer();
    expect(() => projectTrip(agg, { kind: "member", userId: "stranger", homeZone: NY })).toThrow(AccessDenied);
    agg.shareLink = { enabled: false, showsDeadlines: false };
    expect(() => projectTrip(agg, link)).toThrow(AccessDenied);
  });

  it("uses the stored membership role, not the role the requester claims", () => {
    const agg = tripWithViewer();
    const claimsOwner = { ...viewer, role: "owner" };
    const view = projectTrip(agg, claimsOwner);
    expect(view.permissions.canSeeSensitive).toBe(false);
  });
});

describe("projectTrip: you only see your own confirmation codes (WP-69)", () => {
  const LWIN = { id: "user-lwin", traveler: "traveler-lwin" };
  const OUTSIDE_EDITOR = "user-planner";
  const lwin: Requester = { kind: "member", userId: LWIN.id, homeZone: NY };
  const planner: Requester = { kind: "member", userId: OUTSIDE_EDITOR, homeZone: NY };

  function asiaTrip(): TripAggregate {
    const agg = tripWithViewer();
    agg.memberships.push({ tripId: TRIP_ID, userId: LWIN.id, role: "editor" }, { tripId: TRIP_ID, userId: OUTSIDE_EDITOR, role: "editor" });
    agg.travelers.push({ id: LWIN.traveler, tripId: TRIP_ID, name: "Lwin Oo", userId: LWIN.id }, { id: "traveler-maya", tripId: TRIP_ID, name: "Maya Young", userId: null });
    const cx = fixtureItem(agg, byFlight("CX562"));
    cx.travelerIds = [LWIN.traveler];
    cx.private = [{ travelerId: LWIN.traveler, confirmationCode: "CODE_LWIN", seat: "40A", addedBy: USERS.kenny.id }];
    const hotel = fixtureItem(agg, (i) => i.title === "Hotel Kikyo Asakusa");
    hotel.private = [{ travelerId: null, confirmationCode: "CODE_SHARED_TAGGED", price: { amount: "300", currency: "USD" } }];
    const plan = fixtureItem(agg, (i) => i.type === "plan");
    plan.travelerIds = [];
    plan.private = [{ travelerId: null, bookingReference: "CODE_SHARED_UNTAGGED" }];
    const nh147 = fixtureItem(agg, byFlight("NH147"));
    nh147.travelerIds = [...nh147.travelerIds, "traveler-maya"];
    nh147.private.push({ travelerId: "traveler-maya", confirmationCode: "CODE_MAYA", addedBy: USERS.jacob.id });
    return agg;
  }

  const codesSeen = (agg: TripAggregate, r: Requester) => {
    const out = json(projectTrip(agg, r));
    return ["PLACEHOLDER_A", "PLACEHOLDER_B", "CODE_LWIN", "CODE_SHARED_TAGGED", "CODE_SHARED_UNTAGGED", "CODE_MAYA"].filter((c) => out.includes(c));
  };

  it.each([
    ["the owner", owner, ["PLACEHOLDER_A", "CODE_SHARED_TAGGED", "CODE_SHARED_UNTAGGED"]],
    ["an editor on the booking", editor, ["PLACEHOLDER_B", "CODE_SHARED_TAGGED", "CODE_SHARED_UNTAGGED", "CODE_MAYA"]],
    ["an editor who joined part of the trip", lwin, ["CODE_LWIN", "CODE_SHARED_UNTAGGED"]],
    ["an editor who is not a traveler", planner, []],
    ["an invited viewer", viewer, []],
    ["a view link visitor", link, []],
  ])("%s receives exactly the codes that are theirs", (_who, r, expected) => {
    expect(codesSeen(asiaTrip(), r)).toEqual(expected);
  });

  it("a row whose code you cannot see keeps its seat and price but loses the code fields entirely", () => {
    const agg = asiaTrip();
    const view = projectTrip(agg, owner);
    const nh147 = present(view.items.find((i) => i.flight?.flightNumber === "NH147"));
    expect(nh147.private).toEqual([
      { travelerId: TRAVELERS.kenny, seat: "41F", confirmationCode: "PLACEHOLDER_A" },
      { travelerId: TRAVELERS.jacob, seat: "41D" },
    ]);
    const cx = present(view.items.find((i) => i.flight?.flightNumber === "CX562"));
    expect(cx.private).toEqual([{ travelerId: LWIN.traveler, seat: "40A" }]);
    expect(Object.keys(cx.private[0])).not.toContain("confirmationCode");
  });

  it("a row that holds only a hidden code is removed from the projection", () => {
    const view = projectTrip(asiaTrip(), owner);
    const nh147 = present(view.items.find((i) => i.flight?.flightNumber === "NH147"));
    expect(nh147.private.some((p) => p.travelerId === "traveler-maya")).toBe(false);
  });

  it("never sends who added a code", () => {
    for (const r of [owner, editor, lwin]) expect(json(projectTrip(asiaTrip(), r))).not.toContain("addedBy");
  });

  it("a no-account traveler's code passes to the owner when the member who added it leaves", () => {
    const agg = asiaTrip();
    agg.memberships = agg.memberships.filter((m) => m.userId !== USERS.jacob.id);
    expect(codesSeen(agg, owner)).toContain("CODE_MAYA");
  });

  it("a no-account traveler's code passes to the owner when the adding account is deleted", () => {
    const agg = asiaTrip();
    agg.memberships = agg.memberships.filter((m) => m.userId !== USERS.jacob.id);
    for (const t of agg.travelers) if (t.userId === USERS.jacob.id) t.userId = null;
    const nh147 = fixtureItem(agg, byFlight("NH147"));
    nh147.private = nh147.private.map((p) => (p.addedBy === USERS.jacob.id ? { ...p, addedBy: null } : p));
    expect(codesSeen(agg, owner)).toContain("CODE_MAYA");
    expect(codesSeen(agg, lwin)).not.toContain("CODE_MAYA");
  });

  it("a member's own code follows the traveler link, not who added it", () => {
    const agg = asiaTrip();
    expect(codesSeen(agg, owner)).not.toContain("CODE_LWIN");
    expect(codesSeen(agg, lwin)).toContain("CODE_LWIN");
  });

  it("keptCodes names the travelers whose codes an editor cannot see, and whether a shared code is kept", () => {
    const agg = asiaTrip();
    expect(keptCodes(agg, owner, fixtureItem(agg, byFlight("NH147")))).toEqual({
      travelers: [
        { id: TRAVELERS.jacob, linked: true },
        { id: "traveler-maya", linked: false },
      ],
      shared: false,
    });
    expect(keptCodes(agg, lwin, fixtureItem(agg, (i) => i.title === "Hotel Kikyo Asakusa"))).toEqual({ travelers: [], shared: true });
    expect(keptCodes(agg, editor, fixtureItem(agg, (i) => i.title === "Hotel Kikyo Asakusa"))).toEqual({ travelers: [], shared: false });
  });
});

describe("WP-69 round 2: one row per traveler, and codes when a member leaves", () => {
  it("folds a traveler's seat row and code row into one, and leaves two different codes apart", () => {
    expect(oneRowPerTraveler([{ travelerId: "t1", seat: "33K", addedBy: "u-other" }, { travelerId: "t1", confirmationCode: "CODE1", addedBy: "u-owner" }, { travelerId: "t2", seat: "1A" }])).toEqual([{ travelerId: "t1", seat: "33K", confirmationCode: "CODE1", addedBy: "u-owner" }, { travelerId: "t2", seat: "1A" }]);
    expect(oneRowPerTraveler([{ travelerId: null, confirmationCode: "ONE" }, { travelerId: null, confirmationCode: "TWO" }])).toHaveLength(2);
  });

  it("drops a leaving member's own codes and a shared code only they held, and keeps codes others hold", () => {
    const agg = buildFixtureTrip();
    const access = codeAccessOf(agg);
    const own = privateAfterLeaving({ travelerIds: [TRAVELERS.kenny, TRAVELERS.jacob], private: [{ travelerId: TRAVELERS.jacob, confirmationCode: "J1", seat: "2B", notes: "mine" }, { travelerId: TRAVELERS.kenny, confirmationCode: "K1" }, { travelerId: null, bookingReference: "SHARED" }] }, access, USERS.jacob.id);
    expect(own).toEqual([{ travelerId: TRAVELERS.jacob, seat: "2B" }, { travelerId: TRAVELERS.kenny, confirmationCode: "K1" }, { travelerId: null, bookingReference: "SHARED" }]);
    const solo = privateAfterLeaving({ travelerIds: [TRAVELERS.jacob], private: [{ travelerId: null, confirmationCode: "SOLO" }] }, access, USERS.jacob.id);
    expect(solo).toEqual([]);
    expect(privateAfterLeaving({ travelerIds: [TRAVELERS.kenny], private: [{ travelerId: null, confirmationCode: "K2" }] }, access, USERS.jacob.id)).toBeNull();
  });

  it("Undo restores a code that is stored now or has a member to hold it, and never one that would fall to the keeper", () => {
    const agg = buildFixtureTrip();
    const gone = { ...agg, travelers: agg.travelers.map((x) => (x.id === TRAVELERS.jacob ? { ...x, userId: null } : x)), memberships: agg.memberships.filter((m) => m.userId !== USERS.jacob.id) };
    const access = codeAccessOf(gone);
    const target = { travelerIds: [TRAVELERS.kenny, TRAVELERS.jacob], private: [{ travelerId: TRAVELERS.kenny, confirmationCode: "K1" }, { travelerId: TRAVELERS.jacob, confirmationCode: "J1", seat: "2B", addedBy: USERS.jacob.id }] };
    expect(restorableCodes(target, { private: [] }, access, USERS.kenny.id)).toEqual([{ travelerId: TRAVELERS.kenny, confirmationCode: "K1" }, { travelerId: TRAVELERS.jacob, seat: "2B" }]);
    expect(restorableCodes(target, { private: [{ travelerId: TRAVELERS.jacob, confirmationCode: "J1" }] }, access, USERS.kenny.id)).toEqual(target.private);
  });
});
