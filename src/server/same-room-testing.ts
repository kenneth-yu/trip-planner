import { buildFixtureTrip, TRAVELERS, TRIP_ID, USERS } from "@/fixtures/december-trip";
import { fromLocal } from "@/domain/time/format";
import type { Item, Requester } from "@/domain/types";
import { present } from "@/testing/present";
import * as t from "./db/schema";
import { saveItem } from "./repo/trip-repo";
import { testContext } from "./testing";

const TOKYO = "Asia/Tokyo";
export const MOM = { id: "00000000-0000-4000-8122-000000000c01", name: "Mom Fenwick" };
export const MOM_TRAVELER = "00000000-0000-4000-8122-000000000d01";
export const AUNT = { id: "00000000-0000-4000-8122-000000000c02", name: "Aunt Fenwick" };
export const mom: Requester = { kind: "member", userId: MOM.id, homeZone: "America/New_York" };
export const aunt: Requester = { kind: "member", userId: AUNT.id, homeZone: "America/New_York" };
export const SAME_ROOM_LINE = "Back-to-back bookings at Hotel Kappa Ueno: ask to keep the same room.";
export const EDITORS_ONLY = [TRAVELERS.kenny, TRAVELERS.jacob];
export const hiddenFromMom: Partial<Item> = { visibility: "specific", visibleToUserIds: [USERS.kenny.id, USERS.jacob.id] };
export const stayId = (n: number) => `00000000-0000-4000-8122-${String(n).padStart(12, "0")}`;

const stayBase = present(buildFixtureTrip().items.find((i) => i.type === "stay"));

function stay(n: number, checkIn: string, checkOut: string, over: Partial<Item>): Item {
  return {
    ...stayBase,
    id: stayId(n),
    tripId: TRIP_ID,
    title: "Hotel Kappa Ueno",
    start: fromLocal(checkIn, TOKYO),
    end: fromLocal(checkOut, TOKYO),
    startIsEstimated: true,
    endIsEstimated: true,
    location: { name: "Hotel Kappa Ueno", city: "Tokyo" },
    stay: { propertyName: "Hotel Kappa Ueno", kind: "hotel" },
    private: [],
    deadlines: [],
    visibility: "everyone",
    visibleToUserIds: [],
    showAsBusy: false,
    createdBy: USERS.kenny.id,
    updatedBy: USERS.kenny.id,
    travelerIds: [...EDITORS_ONLY, MOM_TRAVELER],
    status: "confirmed",
    booked: true,
    ...over,
  };
}

const flightBase = present(buildFixtureTrip().items.find((i) => i.type === "flight"));

function flight(n: number, number: string, from: string, to: string, leaves: [string, string], lands: [string, string]): Item {
  return {
    ...flightBase,
    id: stayId(n),
    tripId: TRIP_ID,
    title: number,
    start: fromLocal(...leaves),
    end: fromLocal(...lands),
    startIsEstimated: false,
    endIsEstimated: false,
    flight: { airline: "Sky Example", flightNumber: number, fromAirport: from, toAirport: to },
    private: [],
    deadlines: [],
    visibility: "everyone",
    visibleToUserIds: [],
    showAsBusy: false,
    createdBy: USERS.kenny.id,
    updatedBy: USERS.kenny.id,
    travelerIds: [...EDITORS_ONLY, MOM_TRAVELER],
    status: "confirmed",
    booked: true,
  };
}

export const longFlights = (): Item[] => [
  flight(3, "SX161", "JFK", "HND", ["2026-12-11T01:00", "America/New_York"], ["2026-12-12T05:00", TOKYO]),
  flight(4, "SX160", "HND", "JFK", ["2026-12-16T16:30", TOKYO], ["2026-12-16T15:30", "America/New_York"]),
];

export const firstBooking = (over: Partial<Item> = {}) => stay(1, "2026-12-12T15:00", "2026-12-15T11:00", over);
export const nextBooking = (over: Partial<Item> = {}) => stay(2, "2026-12-15T15:00", "2026-12-16T11:00", over);

export async function sameRoomWorld(items: Item[]) {
  const built = await testContext({ withItems: false });
  await built.db.insert(t.users).values([
    { id: MOM.id, name: MOM.name, email: "mom@example.com" },
    { id: AUNT.id, name: AUNT.name, email: "aunt@example.com" },
  ]);
  await built.db.insert(t.memberships).values([
    { tripId: TRIP_ID, userId: MOM.id, role: "viewer" },
    { tripId: TRIP_ID, userId: AUNT.id, role: "viewer" },
  ]);
  await built.db.insert(t.travelers).values({ id: MOM_TRAVELER, tripId: TRIP_ID, name: MOM.name, userId: MOM.id });
  for (const item of items) await saveItem(built.db, item);
  return built;
}

export type SameRoomWorld = Awaited<ReturnType<typeof sameRoomWorld>>;
