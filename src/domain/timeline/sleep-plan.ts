import { DateTime } from "../time/luxon";
import type { Zone, ZonedTime } from "../types";
import type { TripView, VisibleItem } from "../visibility/project";
import { nightStatuses, type NightStatus } from "../checks/checks";
import { flightCities } from "../time/flight-card";
import { formatClockExact, instantMs, localDateKey, toLocal } from "../time/format";
import { airportByCode, sameCity } from "../time/places";
import { exitMs, leadMs, USUAL_CHECK_IN, USUAL_CHECK_OUT } from "./travel-times";

const HOUR = 3600_000;
const BED_TIME = "23:30";
const LONG_GAP_MS = 2 * HOUR;
const CROSSES_MIDNIGHT_BEFORE_HOUR = 6;
const EARLY_ARRIVAL_BEFORE_HOUR = 11;
const VERY_EARLY_LEAVE_BEFORE_HOUR = 5;

export const SLEEP_WARNING_KINDS = ["arrive_overnight", "arrive_early", "leave_very_early", "late_check_out", "on_plane", "lands_same_day", "lands_day_before"] as const;

export type SleepWarningKind = (typeof SLEEP_WARNING_KINDS)[number];

export interface SleepWarning {
  key: string;
  kind: SleepWarningKind;
  text: string;
}

export type HiddenFlag = (flag: SleepWarning) => boolean;

export interface SleepStretch {
  city: string;
  zone: Zone;
  nights: string[];
  checkIn: string;
  checkOut: string;
  title: string;
  datesLine: string;
  arrivalLine: string | null;
  departureLine: string | null;
  warnings: SleepWarning[];
}

export interface SkippedNight {
  night: string;
  reason: "overnight_flight" | "date_line";
  flightId: string;
  lands: ZonedTime;
  landsIsEstimated: boolean;
  landsCity: string | null;
  line: string;
  explanation: string;
}

export type SleepEntry = ({ kind: "stretch" } & SleepStretch) | ({ kind: "plane" } & SkippedNight);

export interface SleepPlan {
  stretches: SleepStretch[];
  planeNights: SkippedNight[];
  entries: SleepEntry[];
  summary: SleepSummary | null;
}

type Leg = VisibleItem;

const byStart = (a: VisibleItem, b: VisibleItem) => instantMs(a.start) - instantMs(b.start);
const dayLabel = (date: string) => DateTime.fromISO(date).toFormat("ccc LLL d", { locale: "en-US" });
const zonePlace = (zone: Zone) => (zone.split("/").pop() ?? zone).replace(/_/g, " ");

const DATE_LINE_MIN_OFFSET_HOURS = 14;

function crossesDateLine(f: VisibleItem): boolean {
  const from = airportByCode(f.flight?.fromAirport ?? "");
  const to = airportByCode(f.flight?.toAirport ?? "");
  if (!from || !to || from.longitude === null || to.longitude === null) return false;
  const hours = Math.abs(DateTime.fromISO(f.end.at, { zone: f.end.zone }).offset - DateTime.fromISO(f.start.at, { zone: f.start.zone }).offset) / 60;
  return Math.abs(from.longitude - to.longitude) > 180 && hours >= DATE_LINE_MIN_OFFSET_HOURS;
}

function destinationCity(leg: Leg): string | null {
  if (leg.type === "flight") return flightCities(leg).to;
  return leg.transfer?.toPlace?.city ?? null;
}

function homeBracket(t: ZonedTime, homeZone: Zone): string {
  if (t.zone === homeZone) return "";
  const local = toLocal(t);
  const home = toLocal({ at: t.at, zone: homeZone });
  const weekday = home.toISODate() === local.toISODate() ? "" : ` ${home.toFormat("ccc", { locale: "en-US" })}`;
  return ` (${formatClockExact(home)}${weekday} ${zonePlace(homeZone)})`;
}

function timeLine(verb: string, t: ZonedTime, place: string, homeZone: Zone, estimated: boolean): string {
  const local = toLocal(t);
  return `${verb} ${dayLabel(local.toISODate())}, ${estimated ? "about " : ""}${formatClockExact(local)} ${place} time${homeBracket(t, homeZone)}.`;
}

export interface SleepSummary {
  nights: number;
  checkIn: string;
  checkOut: string;
  cities: string[];
  heading: string;
  stretchLines: { city: string; checkIn: string; checkOut: string; line: string }[];
  hints: NightHint[];
  moreHints: number;
  nightNotes: string[];
}

export interface NightHint extends SleepWarning {
  why: string;
}

export function sleepWarningKey(kind: SleepWarningKind, leg: Pick<VisibleItem, "id" | "updatedAt">, nights: string[]): string {
  return ["sleep", kind, `${leg.id}@${leg.updatedAt}`, ...nights].join("|");
}

const LONG_FLIGHT_MS = 6 * HOUR;

function groupOpenNights(statuses: NightStatus[], landingDate: string): NightStatus[][] {
  const open = statuses.filter((n) => n.state === "open" && n.city !== null && n.night >= landingDate);
  const groups: NightStatus[][] = [];
  for (const n of open) {
    const last = groups.at(-1)?.at(-1);
    const continues = last !== undefined && sameCity(last.city, n.city) && DateTime.fromISO(last.night).plus({ days: 1 }).toISODate() === n.night;
    if (continues) groups.at(-1)?.push(n);
    else groups.push([n]);
  }
  return groups;
}

function bedMs(night: string, zone: Zone): number {
  return DateTime.fromISO(`${night}T${BED_TIME}`, { zone }).toMillis();
}

function buildStretch(group: NightStatus[], legs: Leg[], homeZone: Zone, statuses: NightStatus[], floor: string, hidden: HiddenFlag): SleepStretch {
  const city = group[0].city ?? "";
  const zone = group[0].zone;
  const first = group[0].night;
  const last = group[group.length - 1].night;
  const arrival = legs
    .filter((l) => instantMs(l.end) <= bedMs(first, zone) && sameCity(destinationCity(l), city))
    .sort((a, b) => instantMs(b.end) - instantMs(a.end))[0];
  const departure = legs.filter((l) => instantMs(l.start) >= bedMs(last, zone)).sort(byStart)[0];
  const arrivesHere = arrival !== undefined && localDateKey(arrival.end) === first;

  const warnings: SleepWarning[] = [];
  const warn = (kind: SleepWarningKind, leg: Leg, text: string) => {
    const flag = { key: sleepWarningKey(kind, leg, [first, last]), kind, text };
    if (!hidden(flag)) warnings.push(flag);
  };
  let nights = group.map((n) => n.night);

  if (arrivesHere && arrival.type === "flight") {
    const ready = instantMs(arrival.end) + exitMs(arrival);
    const readyLocal = DateTime.fromMillis(ready, { zone });
    const readyDate = readyLocal.toISODate();
    if (readyLocal.hour < CROSSES_MIDNIGHT_BEFORE_HOUR) {
      const before = readyLocal.minus({ days: 1 }).toISODate();
      if (before < first && before > floor && statuses.some((n) => n.night === before && n.state !== "covered")) nights = [before, ...nights];
      warn("arrive_overnight", arrival, `You get there around ${formatClockExact(readyLocal)} on ${dayLabel(readyDate)}. Book from the night of ${dayLabel(before)}, so the room is yours when you arrive.`);
    } else if (readyLocal.hour < EARLY_ARRIVAL_BEFORE_HOUR && readyDate === first) {
      warn("arrive_early", arrival, `You get there around ${formatClockExact(readyLocal)}, well before the usual ${USUAL_CHECK_IN.label} check-in. Ask for an early check-in, or book the night before so the room is ready.`);
    }
  }

  const checkIn = nights[0];
  const checkOut = DateTime.fromISO(last).plus({ days: 1 }).toISODate();

  if (departure?.type === "flight") {
    const leave = instantMs(departure.start) - leadMs(departure);
    const leaveLocal = DateTime.fromMillis(leave, { zone: departure.start.zone });
    const checkOutAt = DateTime.fromISO(`${checkOut}T${String(USUAL_CHECK_OUT.hour).padStart(2, "0")}:00`, { zone: departure.start.zone }).toMillis();
    if (leaveLocal.hour < VERY_EARLY_LEAVE_BEFORE_HOUR) {
      warn("leave_very_early", departure, `You leave for the airport around ${formatClockExact(leaveLocal)}. Stay near the airport the last night, or check the hotel's front desk hours.`);
    } else if (leaveLocal.toISODate() === checkOut && leave - checkOutAt >= LONG_GAP_MS) {
      const hours = Math.round((leave - checkOutAt) / HOUR);
      warn("late_check_out", departure, `Check-out is usually ${USUAL_CHECK_OUT.label} and you leave for the airport around ${formatClockExact(leaveLocal)}. Ask for a late check-out, or plan ${hours} hours with your bags.`);
    }
  }

  return {
    city,
    zone,
    nights,
    checkIn,
    checkOut,
    title: `${city}, ${nights.length} ${nights.length === 1 ? "night" : "nights"}`,
    datesLine: `Check in ${dayLabel(checkIn)}, check out ${dayLabel(checkOut)}`,
    arrivalLine: arrivesHere ? timeLine(arrival.type === "flight" ? "You land" : "You arrive", arrival.end, city, homeZone, arrival.endIsEstimated) : null,
    departureLine: departure ? timeLine(departure.type === "flight" ? "You fly out" : "You leave", departure.start, city, homeZone, departure.startIsEstimated) : null,
    warnings: warnings.slice(0, 2),
  };
}

function planeNightsOf(flights: VisibleItem[], statuses: NightStatus[], inStretch: Set<string>, homeZone: Zone): SkippedNight[] {
  const covered = new Set(statuses.filter((n) => n.state === "covered").map((n) => n.night));
  const out = new Map<string, SkippedNight>();
  for (const flight of flights) {
    const departs = localDateKey(flight.start);
    const days = DateTime.fromISO(localDateKey(flight.end)).diff(DateTime.fromISO(departs), "days").days;
    const place = flightCities(flight).to ?? zonePlace(flight.end.zone);
    for (let i = 0; i < days; i++) {
      const night = DateTime.fromISO(departs).plus({ days: i }).toISODate();
      if (inStretch.has(night) || covered.has(night) || out.has(night)) continue;
      out.set(night, {
        night,
        reason: crossesDateLine(flight) ? "date_line" : "overnight_flight",
        flightId: flight.id,
        lands: flight.end,
        landsIsEstimated: flight.endIsEstimated,
        landsCity: flightCities(flight).to,
        line: `${dayLabel(night)}: on the plane. No bed needed.`,
        explanation: timeLine("You are on the plane overnight and land", flight.end, place, homeZone, flight.endIsEstimated),
      });
    }
  }
  return [...out.values()].sort((x, y) => x.night.localeCompare(y.night));
}

function clockAt(t: ZonedTime, estimated: boolean): string {
  return `${estimated ? "about " : ""}${formatClockExact(toLocal(t))}`;
}

function listOf(names: string[]): string {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

interface FlightNote {
  hint: NightHint | null;
  coming: string | null;
}

function noteFor(f: VisibleItem, inStretch: Set<string>, homeCities: Set<string>, homeZone: Zone, from: string): FlightNote | null {
  const hint = (kind: SleepWarningKind, nights: string[], text: string, why: string): FlightNote => ({ hint: { key: sleepWarningKey(kind, f, nights), kind, text, why }, coming: null });
  const departs = localDateKey(f.start);
  const lands = localDateKey(f.end);
  const days = DateTime.fromISO(lands).diff(DateTime.fromISO(departs), "days").days;
  const origin = flightCities(f).from ?? zonePlace(f.start.zone);
  const to = flightCities(f).to ?? zonePlace(f.end.zone);
  const dateLine = crossesDateLine(f);
  const leaves = `You leave ${origin} ${dayLabel(departs)} at ${formatClockExact(toLocal(f.start))}`;
  const arrives = `${dayLabel(lands)} at ${clockAt(f.end, f.endIsEstimated)}`;
  if (days >= 1) {
    const lost = Array.from({ length: days }, (_, i) => DateTime.fromISO(departs).plus({ days: i }).toISODate()).filter((n) => !inStretch.has(n) && n >= from);
    if (!lost.length) return null;
    const names = lost.map(dayLabel);
    if (days === 1) {
      return hint("on_plane", lost, `Not ${names[0]}: you're on the plane.`, `${leaves} and land in ${to} ${arrives} ${to} time${homeBracket(f.end, homeZone)}. The night of ${names[0]} is spent on the plane.`);
    }
    if (!dateLine) {
      const spent = names.length === 1 ? `The night of ${names[0]} is spent on the plane.` : `The clocks jump ahead, so the nights of ${listOf(names).replace(" or ", " and ")} are spent on the plane.`;
      return hint("on_plane", lost, `Not ${listOf(names)}: you're on the plane.`, `${leaves} and land in ${to} ${arrives} ${to} time${homeBracket(f.end, homeZone)}. ${spent}`);
    }
    const skipped = Array.from({ length: days - 1 }, (_, i) => dayLabel(DateTime.fromISO(departs).plus({ days: i + 1 }).toISODate()));
    return hint("on_plane", lost, `Not ${listOf(names)}: you're on the plane.`, `${leaves} and land in ${to} ${arrives} ${to} time. Crossing the date line skips ${listOf(skipped)}, so you spend the nights of ${names.slice(0, -1).join(", ")}${names.length > 1 ? " and " : ""}${names[names.length - 1]} on the plane.`);
  }
  if (instantMs(f.end) - instantMs(f.start) < LONG_FLIGHT_MS || lands < from) return null;
  const atHome = homeCities.has(to);
  if (days === 0 && atHome) return { hint: null, coming: `Coming home, you land in ${to} on ${arrives}, the same day you leave ${origin}. No night on the plane.` };
  if (days === 0) {
    return hint("lands_same_day", [lands], `Includes ${dayLabel(lands)}: you land the same day you leave.`, `${leaves} and land in ${to} ${dayLabel(lands)} at ${clockAt(f.end, f.endIsEstimated)}. ${dateLine ? "You cross the date line" : "The clocks go back"}, so you need a bed in ${to} that night.`);
  }
  if (atHome) return null;
  return hint("lands_day_before", [lands], `Includes ${dayLabel(lands)}: you land the day before you left.`, `${leaves} and land in ${to} ${dayLabel(lands)} at ${clockAt(f.end, f.endIsEstimated)} ${to} time. Crossing the date line puts you a day back, so you need a bed there from the night of ${dayLabel(lands)}.`);
}

const MAX_HINTS = 2;

function nightNotes(flights: VisibleItem[], inStretch: Set<string>, homeZone: Zone, from: string, hidden: HiddenFlag): { hints: NightHint[]; moreHints: number; nightNotes: string[] } {
  const homeCities = new Set([zonePlace(homeZone), flightCities(flights[0]).from].filter((c): c is string => c !== null));
  const notes = flights.flatMap((f) => {
    const note = noteFor(f, inStretch, homeCities, homeZone, from);
    return note && !(note.hint && hidden(note.hint)) ? [note] : [];
  });
  const hints = notes.flatMap((n) => (n.hint ? [n.hint] : []));
  return {
    hints: hints.slice(0, MAX_HINTS),
    moreHints: Math.max(0, hints.length - MAX_HINTS),
    nightNotes: notes.flatMap((n) => [n.hint?.why ?? n.coming ?? ""].filter(Boolean)),
  };
}

const NOTHING_HIDDEN: HiddenFlag = () => false;

export type SettledNight = (night: string) => boolean;

const NOTHING_SETTLED: SettledNight = () => false;

export interface SleepPlanOptions {
  from?: string;
  hidden?: HiddenFlag;
  settled?: SettledNight;
}

export function sleepPlan(view: Pick<TripView, "items" | "homeZone">, opts: SleepPlanOptions = {}): SleepPlan {
  const hidden = opts.hidden ?? NOTHING_HIDDEN;
  const settled = opts.settled ?? NOTHING_SETTLED;
  const items = [...view.items].sort(byStart);
  const flights = items.filter((i) => i.type === "flight");
  if (!flights.length) return { stretches: [], planeNights: [], entries: [], summary: null };
  const legs = items.filter((i) => i.type === "flight" || i.type === "transfer");
  const statuses = nightStatuses(view).map((n): NightStatus => (n.state === "open" && settled(n.night) ? { ...n, state: "covered" } : n));
  const landingDate = [localDateKey(flights[0].end), opts.from ?? ""].sort().at(-1) ?? "";

  const stretches: SleepStretch[] = [];
  for (const group of groupOpenNights(statuses, landingDate)) {
    stretches.push(buildStretch(group, legs, view.homeZone, statuses, stretches.at(-1)?.nights.at(-1) ?? "", hidden));
  }
  const inStretch = new Set(stretches.flatMap((s) => s.nights));
  const planeNights = planeNightsOf(flights, statuses, inStretch, view.homeZone).filter((p) => p.night >= (opts.from ?? ""));

  const entries: SleepEntry[] = [
    ...stretches.map((s) => ({ kind: "stretch" as const, ...s })),
    ...planeNights.map((p) => ({ kind: "plane" as const, ...p })),
  ].sort((a, b) => (a.kind === "stretch" ? a.checkIn : a.night).localeCompare(b.kind === "stretch" ? b.checkIn : b.night));
  const cities = [...new Set(stretches.map((st) => st.city))];
  const nights = stretches.reduce((sum, st) => sum + st.nights.length, 0);
  const summary: SleepSummary | null = stretches.length
    ? {
        nights,
        checkIn: stretches[0].checkIn,
        checkOut: stretches[stretches.length - 1].checkOut,
        cities,
        heading: `${cities.length > 1 ? "You need places to stay" : "You need a place to stay"}: ${nights} ${nights === 1 ? "night" : "nights"}`,
        stretchLines: stretches.map((st) => ({
          city: st.city,
          checkIn: st.checkIn,
          checkOut: st.checkOut,
          line: `${cities.length > 1 ? `${st.city}: ` : ""}Check in ${dayLabel(st.checkIn)} · Check out ${dayLabel(st.checkOut)}`,
        })),
        ...nightNotes(flights, inStretch, view.homeZone, opts.from ?? "", hidden),
      }
    : null;
  return { stretches, planeNights, entries, summary };
}

export function sleepFlags(view: Pick<TripView, "items" | "homeZone">, opts: Omit<SleepPlanOptions, "hidden"> = {}): SleepWarning[] {
  const flags: SleepWarning[] = [];
  sleepPlan(view, {
    ...opts,
    hidden: (flag) => {
      flags.push({ key: flag.key, kind: flag.kind, text: flag.text });
      return false;
    },
  });
  return flags;
}
