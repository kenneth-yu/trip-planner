import fc from "fast-check";
import { fixtureUuid } from "@/fixtures/december-trip";
import { addressesIn, UNREADABLE_ADDRESS } from "@/fixtures/addresses";
import { DateTime } from "@/domain/time/luxon";
import { fromLocal } from "@/domain/time/format";
import { present } from "./present";
import type { Item, Location, Membership, Requester, Role, Traveler, TripAggregate, Visibility, ZonedTime } from "@/domain/types";

export const SHAPED_TRIP_ID = fixtureUuid(3, 98);

export interface Stop {
  city: string;
  airport: string;
  zone: string;
}

export const STOPS: readonly Stop[] = [
  { city: "Tokyo", airport: "HND", zone: "Asia/Tokyo" },
  { city: "Hong Kong", airport: "HKG", zone: "Asia/Hong_Kong" },
  { city: "Shenzhen", airport: "SZX", zone: "Asia/Shanghai" },
  { city: "Macau", airport: "MFM", zone: "Asia/Macau" },
  { city: "Singapore", airport: "SIN", zone: "Asia/Singapore" },
  { city: "Tokyo", airport: "NRT", zone: "Asia/Tokyo" },
  { city: "Osaka", airport: "KIX", zone: "Asia/Tokyo" },
];

const HOME: Stop = { city: "New York", airport: "JFK", zone: "America/New_York" };
const PEARL_RIVER = new Set(["Hong Kong", "Shenzhen", "Macau"]);

export type PlaceShape = "city" | "address" | "unknown" | "name";
export type StayLayout = "whole" | "split" | "overlap" | "gap" | "none";

interface StaySpec {
  shape: PlaceShape;
  confirmed: boolean;
  checkInHour: number;
  cutoff: string | null;
}

interface PlanSpec {
  night: number;
  hour: number;
  minutes: number;
}

interface StopSpec {
  stop: number;
  nights: number;
  layout: StayLayout;
  cut: number;
  stays: [StaySpec, StaySpec];
  departHour: number;
  travelMinutes: number;
  plans: PlanSpec[];
}

interface SharingSpec {
  visibility: Visibility;
  creator: number;
  visibleTo: number[];
  booked: boolean;
  travelers: number[];
}

export interface ShapeSpec {
  startDay: number;
  outboundHour: number;
  outboundMinutes: number;
  stops: StopSpec[];
  sharing: SharingSpec[];
}

const staySpec: fc.Arbitrary<StaySpec> = fc.record({
  shape: fc.constantFrom<PlaceShape>("city", "address", "address", "unknown", "name"),
  confirmed: fc.oneof({ weight: 5, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
  checkInHour: fc.integer({ min: 12, max: 23 }),
  cutoff: fc.option(fc.constantFrom("18:00", "20:00", "21:00", "22:00"), { nil: null, freq: 2 }),
});

const stopSpec: fc.Arbitrary<StopSpec> = fc.record({
  stop: fc.nat(STOPS.length - 1),
  nights: fc.integer({ min: 1, max: 4 }),
  layout: fc.constantFrom<StayLayout>("whole", "whole", "split", "overlap", "gap", "none"),
  cut: fc.nat(3),
  stays: fc.tuple(staySpec, staySpec),
  departHour: fc.integer({ min: 0, max: 23 }),
  travelMinutes: fc.oneof(fc.integer({ min: 45, max: 480 }), fc.constantFrom(90, 245, 335, 420)),
  plans: fc.array(fc.record({ night: fc.nat(4), hour: fc.integer({ min: 7, max: 23 }), minutes: fc.integer({ min: 30, max: 240 }) }), { maxLength: 3 }),
});

const sharingSpec: fc.Arbitrary<SharingSpec> = fc.record({
  visibility: fc.constantFrom<Visibility>("everyone", "everyone", "everyone", "everyone", "only_me", "specific"),
  creator: fc.nat(2),
  visibleTo: fc.array(fc.nat(2), { maxLength: 2 }),
  booked: fc.oneof({ weight: 5, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
  travelers: fc.oneof({ weight: 4, arbitrary: fc.constant<number[]>([]) }, { weight: 1, arbitrary: fc.array(fc.nat(1), { minLength: 1, maxLength: 2 }) }),
});

export const shapeSpec: fc.Arbitrary<ShapeSpec> = fc.record({
  startDay: fc.integer({ min: 0, max: 60 }),
  outboundHour: fc.integer({ min: 0, max: 23 }),
  outboundMinutes: fc.integer({ min: 12 * 60, max: 16 * 60 }),
  stops: fc.array(stopSpec, { minLength: 1, maxLength: 4 }),
  sharing: fc.array(sharingSpec, { minLength: 40, maxLength: 40 }),
});

export const stayMarker = (n: number) => `Stay s${String(n).padStart(3, "0")}x`;
export const itemIdOf = (n: number) => fixtureUuid(4, 900 + n);

function locationOf(shape: PlaceShape, stop: Stop, name: string, n: number): Location {
  if (shape === "city") return { name, city: stop.city };
  if (shape === "name") return { name };
  if (shape === "unknown") return { name, address: UNREADABLE_ADDRESS };
  const corpus = addressesIn(stop.city);
  return { name, address: corpus.length ? present(corpus[n % corpus.length]).address : UNREADABLE_ADDRESS };
}

const local = (day: DateTime, hour: number, zone: string): ZonedTime => fromLocal(day.set({ hour, minute: 0 }).toFormat("yyyy-MM-dd'T'HH:mm"), zone);

interface Draft {
  type: Item["type"];
  title: string;
  start: ZonedTime;
  end: ZonedTime;
  location: Location | null;
  flight?: Item["flight"];
  stay?: Item["stay"];
  transfer?: Item["transfer"];
  status: Item["status"];
}

function leg(from: Stop, to: Stop, departs: ZonedTime, minutes: number, n: number, byTransfer: boolean): Draft {
  const endMs = Date.parse(departs.at) + minutes * 60_000;
  const end = { at: new Date(endMs).toISOString(), zone: to.zone };
  if (byTransfer) {
    return { type: "transfer", title: `Ferry f${String(n).padStart(3, "0")}x to ${to.city}`, start: departs, end, location: null, transfer: { mode: "ferry", fromPlace: { city: from.city }, toPlace: { city: to.city } }, status: "confirmed" };
  }
  return { type: "flight", title: `TA${100 + n}`, start: departs, end, location: null, flight: { flightNumber: `TA${100 + n}`, airline: "Test Air", fromAirport: from.airport, toAirport: to.airport }, status: "confirmed" };
}

export function draftsOf(spec: ShapeSpec): Draft[] {
  const drafts: Draft[] = [];
  const first = DateTime.fromISO("2026-12-01", { zone: HOME.zone }).plus({ days: spec.startDay });
  let departs = local(first, spec.outboundHour, HOME.zone);
  let from = HOME;
  let minutes = spec.outboundMinutes;
  for (const s of spec.stops) {
    const stop = present(STOPS[s.stop]);
    const byTransfer = PEARL_RIVER.has(from.city) && PEARL_RIVER.has(stop.city) && from.city !== stop.city;
    if (from.city !== stop.city) {
      const move = leg(from, stop, departs, minutes, drafts.length, byTransfer);
      drafts.push(move);
      departs = move.end;
    }
    const arrival = DateTime.fromISO(departs.at, { zone: stop.zone }).startOf("day");
    const nightOf = (k: number) => arrival.plus({ days: k });
    const stay = (n: number, fromNight: number, toNight: number) => {
      const spec = s.stays[n];
      const name = stayMarker(drafts.length);
      drafts.push({
        type: "stay",
        title: name,
        start: local(nightOf(fromNight), spec.checkInHour, stop.zone),
        end: local(nightOf(toNight), 11, stop.zone),
        location: locationOf(spec.shape, stop, name, drafts.length),
        stay: { propertyName: name, kind: "hotel", ...(spec.cutoff ? { lateArrivalCutoff: spec.cutoff } : {}) },
        status: spec.confirmed ? "confirmed" : "needs_review",
      });
    };
    const cut = 1 + (s.cut % Math.max(1, s.nights - 1));
    if (s.layout === "whole") stay(0, 0, s.nights);
    if (s.layout === "split") {
      stay(0, 0, Math.min(cut, s.nights));
      if (cut < s.nights) stay(1, cut, s.nights);
    }
    if (s.layout === "overlap") {
      stay(0, 0, s.nights);
      stay(1, Math.min(cut, s.nights - 1), s.nights);
    }
    if (s.layout === "gap" && cut < s.nights) stay(0, 0, cut);
    for (const p of s.plans) {
      const day = nightOf(p.night % (s.nights + 1));
      const start = local(day, p.hour, stop.zone);
      drafts.push({
        type: "plan",
        title: `Plan p${String(drafts.length).padStart(3, "0")}x`,
        start,
        end: { at: new Date(Date.parse(start.at) + p.minutes * 60_000).toISOString(), zone: stop.zone },
        location: { city: stop.city },
        status: "confirmed",
      });
    }
    departs = local(nightOf(s.nights), s.departHour, stop.zone);
    minutes = s.travelMinutes;
    from = stop;
  }
  drafts.push(leg(from, HOME, departs, Math.max(minutes, 12 * 60), drafts.length, false));
  return drafts;
}

const USERS = [fixtureUuid(1, 1), fixtureUuid(1, 2), fixtureUuid(1, 31)];
const TRAVELERS = [fixtureUuid(2, 1), fixtureUuid(2, 2)];
const ROLES: Role[] = ["owner", "editor", "viewer"];

export function shapedTrip(spec: ShapeSpec): TripAggregate {
  const items: Item[] = draftsOf(spec).map((d, n) => {
    const share = present(spec.sharing[n % spec.sharing.length]);
    const creator = present(USERS[share.creator % USERS.length]);
    return {
      ...d,
      id: itemIdOf(n),
      tripId: SHAPED_TRIP_ID,
      startIsEstimated: false,
      endIsEstimated: false,
      travelerIds: [...new Set(share.travelers.map((t) => present(TRAVELERS[t % TRAVELERS.length])))],
      visibility: share.visibility,
      visibleToUserIds: share.visibility === "specific" ? [...new Set(share.visibleTo.map((u) => present(USERS[u % USERS.length])))] : [],
      showAsBusy: false,
      booked: share.booked,
      notes: "",
      flags: [],
      private: [],
      deadlines: [],
      createdBy: creator,
      updatedBy: creator,
      createdAt: "2026-11-20T12:00:00.000Z",
      updatedAt: "2026-11-21T12:00:00.000Z",
    };
  });
  const memberships: Membership[] = USERS.map((userId, j) => ({ tripId: SHAPED_TRIP_ID, userId, role: present(ROLES[j]) }));
  const travelers: Traveler[] = TRAVELERS.map((id, j) => ({ id, tripId: SHAPED_TRIP_ID, name: j === 0 ? "Traveller One" : "Traveller Two", userId: present(USERS[j]) }));
  return {
    trip: { id: SHAPED_TRIP_ID, name: "Shaped trip", ownerId: present(USERS[0]), viewersSeeDeadlines: true, createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" },
    memberships,
    travelers,
    items,
    shareLink: { enabled: true, showsDeadlines: true },
  };
}

export const VIEWERS: readonly Requester[] = [
  ...USERS.map((userId): Requester => ({ kind: "member", userId, homeZone: HOME.zone })),
  { kind: "link", homeZone: HOME.zone },
];

export const shapedTripArb: fc.Arbitrary<TripAggregate> = shapeSpec.map(shapedTrip);
