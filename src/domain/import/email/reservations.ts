import { getCountry } from "countries-and-timezones";
import type { ItemPrivate, Zone } from "../../types";
import { airportZone } from "../../time/places";
import { placeZone, type PlaceQuery } from "../../time/resolve-place";
import { DEFAULT_CHECK_IN, DEFAULT_CHECK_OUT, type MapContext } from "../calendar-event";
import { airlineFor } from "../airlines";
import type { ProposedItem } from "../proposal";
import {
  MAX_RESERVATIONS,
  distinctCandidates,
  eventReservationSchema,
  extractBlocks,
  findReservations,
  flightReservationSchema,
  lodgingReservationSchema,
  statusOf,
  type AddressData,
  type Candidate,
  type EventReservationData,
  type FlightReservationData,
  type LodgingReservationData,
  type PlaceData,
} from "./jsonld";
import { Unreadable, atClock, endsBeforeStart, isDateOnly, localDay, readDateTime, readDay } from "./jsonld-time";
import type { EmailInput, EmailParseResult } from "./types";

const TOO_MUCH = "This email has more bookings than we read at once. Add the rest by hand.";
const BAD_JSON = "Some booking details in this email couldn't be read.";
const BAD_BOOKING = "One booking in this email couldn't be read. Add it by hand.";
const NOT_CONFIRMED = "The email says this booking isn't confirmed yet.";
const ENDS_BEFORE = "This ends before it starts. Check both times.";
const NO_NAME = "What's it called? The email didn't say.";

type Confirmation = "confirmed" | "unconfirmed";

interface Mapped {
  item: ProposedItem;
  row: ItemPrivate | null;
}

interface FlightGroup {
  item: ProposedItem;
  count: number;
}

function privateRow(data: { reservationNumber?: string; totalPrice?: string; priceCurrency?: string }, seat: string | undefined, travelerId: string | null): ItemPrivate | null {
  const row: ItemPrivate = { travelerId };
  if (data.reservationNumber) row.confirmationCode = data.reservationNumber;
  if (seat) row.seat = seat;
  if (data.totalPrice && data.priceCurrency) row.price = { amount: data.totalPrice, currency: data.priceCurrency };
  return Object.keys(row).length > 1 ? row : null;
}

function soleTraveler(ctx: MapContext): string | null {
  return ctx.travelerIds.length === 1 ? ctx.travelerIds[0] : null;
}

function finish(item: Omit<ProposedItem, "status" | "problems" | "notes" | "deadlines">, problems: string[], confirmation: Confirmation): ProposedItem {
  const all = confirmation === "unconfirmed" ? [...problems, NOT_CONFIRMED] : problems;
  return { ...item, deadlines: [], notes: "", status: all.length ? "needs_review" : "confirmed", problems: all };
}

function flightNumberOf(raw: string | undefined, airlineCode: string | undefined): string | null {
  if (!raw) return null;
  const number = raw.replace(/\s+/g, "").toUpperCase();
  if (airlineCode && number.startsWith(airlineCode) && /^\d{1,4}[A-Z]?$/.test(number.slice(airlineCode.length))) return number;
  if (airlineCode && /^\d{1,4}[A-Z]?$/.test(number)) return `${airlineCode}${number}`;
  if (/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(number) && /[A-Z]/.test(number.slice(0, 2))) return number;
  return null;
}

function mapFlight(data: FlightReservationData, confirmation: Confirmation, ctx: MapContext): Mapped & { key: string } {
  const f = data.reservationFor;
  if (!f) throw new Unreadable();
  const airline = f.airline;
  const flightNumber = flightNumberOf(f.flightNumber, airline?.iataCode);
  if (!flightNumber || !f.departureTime) throw new Unreadable();
  const from = f.departureAirport?.iataCode;
  const to = f.arrivalAirport?.iataCode;
  const fromZone = from ? airportZone(from) : null;
  const toZone = to ? airportZone(to) : null;
  const problems: string[] = [];
  if (!fromZone) problems.push("Which airport does this flight leave from?");
  if (!toZone) problems.push("Which airport does this flight land at?");
  const departure = readDateTime(f.departureTime, fromZone ?? ctx.homeZone);
  if (fromZone && departure.wallClockDiffers) problems.push(`The email's time for this flight does not match ${from} time. Check it.`);
  const start = departure.time;
  let end = { at: start.at, zone: toZone ?? ctx.homeZone };
  let endIsEstimated = true;
  if (f.arrivalTime) {
    const arrival = readDateTime(f.arrivalTime, toZone ?? ctx.homeZone);
    if (toZone && arrival.wallClockDiffers) problems.push(`The email's time for this flight does not match ${to} time. Check it.`);
    end = arrival.time;
    endIsEstimated = false;
    if (endsBeforeStart(start, end)) problems.push(ENDS_BEFORE);
  } else {
    problems.push("When does this flight land?");
  }
  const item = finish(
    {
      type: "flight",
      title: flightNumber,
      start,
      end,
      startIsEstimated: false,
      endIsEstimated,
      location: null,
      flight: { flightNumber, fromAirport: from ?? "", toAirport: to ?? "", airline: airlineFor(flightNumber) ?? airline?.name },
      travelerIds: [...ctx.travelerIds],
      private: [],
    },
    problems,
    confirmation,
  );
  const row = privateRow(data, data.reservedTicket?.ticketedSeat?.seatNumber, soleTraveler(ctx));
  return { item, row, key: `${flightNumber}|${start.at}|${from ?? ""}|${to ?? ""}` };
}

function countryName(country: string | undefined): string | undefined {
  if (!country) return undefined;
  if (/^[A-Za-z]{2}$/.test(country)) return getCountry(country.toUpperCase())?.name ?? country;
  return country;
}

interface Placement {
  query: PlaceQuery;
  address: string | undefined;
  city: string | undefined;
}

function placementOf(address: AddressData | undefined, name: string | undefined): Placement {
  if (!address) return { query: name ? { address: name } : {}, address: undefined, city: undefined };
  if (address.text !== undefined) return { query: { address: address.text }, address: address.text, city: undefined };
  const region = [address.addressRegion, address.postalCode].filter(Boolean).join(" ");
  const country = countryName(address.addressCountry);
  const full = [address.streetAddress, address.addressLocality, region, country].filter(Boolean).join(", ");
  const query: PlaceQuery = {};
  if (address.addressLocality) query.city = address.addressLocality;
  if (full) query.address = full;
  if (country) query.country = country;
  return { query, address: full || undefined, city: address.addressLocality };
}

function locationOf(name: string | undefined, placement: Placement, city: string | undefined): ProposedItem["location"] {
  return { ...(name ? { name } : {}), ...(placement.address ? { address: placement.address } : {}), ...(city ? { city } : {}) };
}

const SCHEMA_PREFIX = /^https?:\/\/schema\.org\//i;
const RENTAL_TYPES = new Set(["VacationRental", "Apartment", "House", "SingleFamilyResidence"]);

function mapLodging(data: LodgingReservationData, confirmation: Confirmation, ctx: MapContext): Mapped {
  const l = data.reservationFor;
  if (!l) throw new Unreadable();
  const checkIn = data.checkinTime ?? l.checkinTime;
  const checkOut = data.checkoutTime ?? l.checkoutTime;
  if (!checkIn || !checkOut) throw new Unreadable();
  const problems: string[] = [];
  const placement = placementOf(l.address, undefined);
  const placed = placeZone(placement.query, localDay(checkIn), ctx);
  if (placed.problem) problems.push(placed.problem);
  const zone = placed.zone;
  const start = stayTime(checkIn, DEFAULT_CHECK_IN, zone);
  const end = stayTime(checkOut, DEFAULT_CHECK_OUT, zone);
  if (endsBeforeStart(start.time, end.time)) problems.push(ENDS_BEFORE);
  const propertyTypes = Array.isArray(l["@type"]) ? l["@type"] : l["@type"] ? [l["@type"]] : [];
  const kind = propertyTypes.some((t) => RENTAL_TYPES.has(t.replace(SCHEMA_PREFIX, ""))) ? "rental" : "hotel";
  if (!l.name) problems.push(NO_NAME);
  const title = l.name ?? "Stay";
  const item = finish(
    {
      type: "stay",
      title,
      start: start.time,
      end: end.time,
      startIsEstimated: start.estimated,
      endIsEstimated: end.estimated,
      location: locationOf(l.name, placement, placed.city),
      stay: { propertyName: title, kind },
      travelerIds: [...ctx.travelerIds],
      private: [],
    },
    problems,
    confirmation,
  );
  return { item, row: privateRow(data, undefined, soleTraveler(ctx)) };
}

function stayTime(text: string, defaultClock: string, zone: Zone) {
  if (isDateOnly(text)) return { time: atClock(readDay(text), defaultClock, zone), estimated: true };
  return { time: readDateTime(text, zone).time, estimated: false };
}

function placeOf(location: PlaceData | undefined): { address: AddressData | undefined; name: string | undefined } {
  if (!location) return { address: undefined, name: undefined };
  return { address: location.address, name: location.name };
}

function mapEvent(data: EventReservationData, confirmation: Confirmation, ctx: MapContext): Mapped {
  const e = data.reservationFor;
  if (!e || !e.startDate) throw new Unreadable();
  const problems: string[] = [];
  const day = localDay(e.startDate);
  const { address, name: placeName } = placeOf(e.location);
  const placement = placementOf(address, placeName);
  let zone: Zone;
  let city: string | undefined;
  if (address || placeName) {
    const placed = placeZone(placement.query, day, ctx);
    if (placed.problem) problems.push(placed.problem);
    zone = placed.zone;
    city = placed.city;
  } else {
    zone = ctx.zoneOnDate?.(day) ?? ctx.homeZone;
    problems.push("Where is this? No place came with it.");
  }
  let needsClock = false;
  const read = (text: string) => {
    if (!isDateOnly(text)) return { time: readDateTime(text, zone).time, estimated: false };
    needsClock = true;
    return { time: atClock(readDay(text), "00:00", zone), estimated: true };
  };
  const start = read(e.startDate);
  const end = e.endDate ? read(e.endDate) : { time: start.time, estimated: true };
  if (needsClock) problems.push("What time is this?");
  if (endsBeforeStart(start.time, end.time)) problems.push(ENDS_BEFORE);
  if (!e.name) problems.push(NO_NAME);
  const hasLocation = Boolean(address || placeName);
  const item = finish(
    {
      type: "plan",
      title: e.name ?? "Plan",
      start: start.time,
      end: end.time,
      startIsEstimated: start.estimated,
      endIsEstimated: end.estimated,
      location: hasLocation ? locationOf(placeName, placement, city) : null,
      travelerIds: [...ctx.travelerIds],
      private: [],
    },
    problems,
    confirmation,
  );
  return { item, row: privateRow(data, undefined, soleTraveler(ctx)) };
}

function mapCandidate(candidate: Candidate, confirmation: Confirmation, ctx: MapContext): Mapped & { key: string | null } {
  if (candidate.kind === "FlightReservation") return mapFlight(flightReservationSchema.parse(candidate.node), confirmation, ctx);
  if (candidate.kind === "LodgingReservation") return { ...mapLodging(lodgingReservationSchema.parse(candidate.node), confirmation, ctx), key: null };
  return { ...mapEvent(eventReservationSchema.parse(candidate.node), confirmation, ctx), key: null };
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    if (e instanceof SyntaxError) return { ok: false };
    throw e;
  }
}

function samePassengerRow(a: ItemPrivate, b: ItemPrivate): boolean {
  if (a.seat === undefined || b.seat === undefined) return false;
  return a.seat === b.seat && a.confirmationCode === b.confirmationCode && a.price?.amount === b.price?.amount && a.price?.currency === b.price?.currency;
}

function mergeFlight(group: FlightGroup, mapped: Mapped) {
  const row = mapped.row;
  if (!row || !group.item.private.some((known) => samePassengerRow(known, row))) {
    group.count += 1;
    if (group.count === 2) group.item.private = group.item.private.map((known) => ({ ...known, travelerId: null }));
    if (row) group.item.private.push({ ...row, travelerId: null });
  }
  for (const problem of mapped.item.problems) if (!group.item.problems.includes(problem)) group.item.problems.push(problem);
  if (group.item.problems.length) group.item.status = "needs_review";
}

function sourceOf(input: EmailInput): string {
  const html = input.html !== null && input.html.trim() !== "" ? input.html : null;
  return html ?? input.text ?? "";
}

export function parseReservations(input: EmailInput, ctx: MapContext): EmailParseResult {
  const unparsed: string[] = [];
  const note = (line: string) => {
    if (!unparsed.includes(line)) unparsed.push(line);
  };
  const extracted = extractBlocks(sourceOf(input));
  let tooMuch = extracted.skipped;
  const candidates: Candidate[] = [];
  for (const block of extracted.blocks) {
    const json = parseJson(block);
    if (!json.ok) {
      note(BAD_JSON);
      continue;
    }
    candidates.push(...findReservations(json.value));
  }
  let cancelled = 0;
  const live: { candidate: Candidate; confirmation: Confirmation }[] = [];
  for (const candidate of distinctCandidates(candidates)) {
    const status = statusOf(candidate.node);
    if (status === "cancelled") cancelled += 1;
    else live.push({ candidate, confirmation: status });
  }
  if (live.length > MAX_RESERVATIONS) {
    live.length = MAX_RESERVATIONS;
    tooMuch = true;
  }
  const proposals: ProposedItem[] = [];
  const flights = new Map<string, FlightGroup>();
  for (const { candidate, confirmation } of live) {
    try {
      const mapped = mapCandidate(candidate, confirmation, ctx);
      const group = mapped.key === null ? undefined : flights.get(mapped.key);
      if (group) {
        mergeFlight(group, mapped);
        continue;
      }
      if (mapped.row) mapped.item.private.push(mapped.row);
      proposals.push(mapped.item);
      if (mapped.key !== null) flights.set(mapped.key, { item: mapped.item, count: 1 });
    } catch (e) {
      if (!(e instanceof Unreadable)) throw e;
      note(BAD_BOOKING);
    }
  }
  if (tooMuch) note(TOO_MUCH);
  return { proposals, unparsed, cancelled };
}
