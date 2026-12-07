import type { ReactNode } from "react";
import Link from "@/app/ui/link";
import styles from "./days.module.css";
import formStyles from "@/app/ui/item-form/item-form.module.css";
import { AddedMarker } from "@/app/ui/item-form/added-marker";
import { FlashStatus } from "@/app/ui/item-form/flash-status";
import { FLASH_MESSAGE } from "@/app/ui/item-form/flash";
import { PlaneIcon } from "@/app/ui/plane-icon";

import type { Day, DayEntry } from "@/domain/time/days";
import type { FlightCard } from "@/domain/time/flight-card";
import type { TripView, VisibleItem } from "@/domain/visibility/project";
import { stayCities } from "@/domain/timeline/trip-grid";
import { groupFreeDays } from "@/domain/time/days";
import { travelLines } from "@/domain/time/travel-lines";
import { rowKey } from "@/domain/smarts/rows";
import { SmartFlashes, SmartRow, TipsIntro, type SmartRows } from "./smart-row";
import { cutForDay, ideaSecondLine, ideasForDay, type Idea } from "@/domain/ideas/ideas";
import { formatShortDate } from "@/domain/time/format";
import { DateTime } from "@/domain/time/luxon";
import { DayIdeas, type DayIdeaGroup } from "./day-ideas";
import { ideaGroupAnchor } from "./ideas/anchor";
import { dayChoice } from "./ideas/day-choices";

const CITY_CLASSES = [styles.city1, styles.city2, styles.city3, styles.city4, styles.city5];

export function cityColors(view: TripView): Map<string, string> {
  return new Map(stayCities(view).map((city, i) => [city, CITY_CLASSES[i % CITY_CLASSES.length]]));
}

function SharedCue({ item }: { item: VisibleItem | undefined }) {
  if (!item || item.visibility === "everyone") return null;
  return <span className={formStyles.cue}>{item.visibility === "only_me" ? "Only you" : "Not shared with everyone"}</span>;
}

function Flight({ card, itemId, item }: { card: FlightCard; itemId: string; item: VisibleItem | undefined }) {
  return (
    <div className={styles.flight}>
      <div className={styles.flightHead}>
        <PlaneIcon className={styles.plane} />
        {card.header}
        <AddedMarker itemId={itemId} />
        <SharedCue item={item} />
      </div>
      <div className={styles.legs}>
        <div>
          <div className={styles.key}>{card.depart.time}</div>
          <div className={styles.legPlace}>{card.depart.place}</div>
        </div>
        <div className={styles.duration}>{card.duration}</div>
        <div className={styles.arrive}>
          <div className={styles.key}>
            <span className={styles.arrivalTime}>{card.arrive.time}</span>
            {card.arrive.tag && <span className={styles.tag}>{card.arrive.tag}</span>}
          </div>
          <div className={styles.legPlace}>
            {card.arrive.place}
            {card.arrive.home && (
              <>
                <span className={styles.sep}> · </span>
                <span className={styles.home}>{card.arrive.home}</span>
              </>
            )}
          </div>
        </div>
      </div>
      {card.clockSentence && <div className={styles.clock}>{card.clockSentence}</div>}
    </div>
  );
}

function TravelLines({ entries }: { entries: DayEntry[] }) {
  const { lines, more } = travelLines(entries);
  if (!lines.length) return null;
  return (
    <span className={styles.travel}>
      {lines.map((line) => (
        <span key={line} className={styles.travelLine}>
          <PlaneIcon className={styles.plane} />
          {line}
        </span>
      ))}
      {more && <span className={styles.travelMore}>{more}</span>}
    </span>
  );
}

function Row({ href, linked, className, children }: { href: string; linked: boolean; className: string; children: ReactNode }) {
  if (!linked) return <div className={className}>{children}</div>;
  return (
    <Link className={className} href={href}>
      {children}
    </Link>
  );
}

function Entry({ entry, view, colors, smart }: { entry: DayEntry; view: TripView; colors: Map<string, string>; smart: SmartRows | undefined }) {
  if (entry.kind === "arrival") {
    return <li className={styles.arrival}>{entry.time}  {entry.text}</li>;
  }
  if (entry.kind === "in_air") {
    return <li className={styles.arrival}>{entry.text}</li>;
  }
  if (entry.kind === "other") {
    const href = `/trips/${view.trip.id}/items/${entry.itemId}`;
    const body = (
      <>
        <span className={styles.otherTime}>{entry.time}</span>
        <span>
          <span className={styles.otherNames}>{entry.names}</span> <span className={styles.otherRest}>{entry.rest}</span>
        </span>
      </>
    );
    return <li className={styles.other}>{view.permissions.role === "link" ? <div className={styles.otherLink}>{body}</div> : <Link className={styles.otherLink} href={href}>{body}</Link>}</li>;
  }
  if (entry.kind === "staying") {
    return (
      <li className={styles.entry}>
        <Row className={styles.row} href={`/trips/${view.trip.id}/items/${entry.itemId}`} linked={view.permissions.role !== "link"}>
          <span className={styles.time}>after</span>
          <span>
            {entry.title}
            {entry.place && <span className={styles.sub}>{entry.place}</span>}
          </span>
        </Row>
      </li>
    );
  }
  if (entry.kind === "busy") {
    return (
      <li className={styles.entry}>
        <div className={styles.static}>
          <span className={styles.time}>{entry.time}</span>
          <span>Busy</span>
        </div>
      </li>
    );
  }
  const item = view.items.find((i) => i.id === entry.itemId);
  const href = `/trips/${view.trip.id}/items/${entry.itemId}`;
  const linked = view.permissions.role !== "link";
  if (entry.kind === "flight") {
    return (
      <li className={`${styles.entry} ${styles.flightEntry}`}>
        <Row className={styles.flightRow} href={href} linked={linked}>
          <Flight card={entry.card} itemId={entry.itemId} item={item} />
        </Row>
        <SmartRow tripId={view.trip.id} canActOnChecks={view.permissions.canEdit} row={smart?.rows.get(rowKey(entry.itemId, "flight"))} />
      </li>
    );
  }
  const isStay = entry.kind === "check_in" || entry.kind === "check_out";
  const city = isStay ? entry.place : null;
  const title = entry.kind === "event" ? entry.title : entry.text;
  const place = entry.place;
  const stayWords = entry.kind === "check_in" || entry.kind === "check_out" ? { lead: entry.lead, note: entry.note } : { lead: null, note: null };
  const lead = stayWords.lead;
  return (
    <li className={styles.entry}>
      <Row className={isStay ? `${styles.row} ${styles.stay} ${(city && colors.get(city)) || ""}` : styles.row} href={href} linked={linked}>
          <span className={styles.time}>
            {lead ?? entry.time}
            {lead === null && entry.home && <span className={styles.home}>{entry.home}</span>}
          </span>
          <span>
            {title}
            {stayWords.note && <span className={styles.sub}>{stayWords.note}</span>}
            {entry.kind !== "check_out" && <AddedMarker itemId={entry.itemId} />}
            {entry.kind !== "check_out" && <SharedCue item={item} />}
            {place && entry.kind === "event" && <span className={styles.sub}>{place}</span>}
            {item && !item.booked && entry.kind !== "check_out" && <span className={styles.sub}>Not booked yet</span>}
            {item && item.flags.length > 0 && <span className={styles.flagged}>Check where this is</span>}
          </span>
      </Row>
      <SmartRow tripId={view.trip.id} canActOnChecks={view.permissions.canEdit} row={smart?.rows.get(rowKey(entry.itemId, entry.kind))} />
    </li>
  );
}

function addTarget(view: TripView, day: { key: string; keys: string[] }, todayKey: string): string | null {
  if (!view.permissions.canEdit) return null;
  return [...day.keys, day.key].find((key) => key >= todayKey) ?? null;
}

function dayIdeaGroups(view: TripView, allDays: Day[], day: Pick<Day, "place" | "key"> & { keys: string[] }, ideas: Idea[], target: string | null): DayIdeaGroup[] {
  return cutForDay(ideasForDay(day, ideas)).map((group) => ({
    city: group.city,
    anchor: ideaGroupAnchor(group.city),
    day: target === null ? null : dayChoice(view, allDays, group.city, target),
    total: group.total,
    shown: group.shown.map((idea) => ({
      id: idea.id,
      title: idea.title,
      second: ideaSecondLine(idea),
      onDate: idea.onDate,
      time: idea.startsAt && idea.whenZone ? DateTime.fromISO(idea.startsAt, { zone: "utc" }).setZone(idea.whenZone).toFormat("HH:mm") : null,
    })),
  }));
}

function DayIdeasFor({ view, days, day, ideas, todayKey }: { view: TripView; days: Day[]; day: Pick<Day, "place" | "key"> & { keys: string[] }; ideas: Idea[]; todayKey: string }) {
  const target = addTarget(view, day, todayKey);
  return <DayIdeas tripId={view.trip.id} addLabel={target === null ? null : formatShortDate(DateTime.fromISO(target))} groups={dayIdeaGroups(view, days, day, ideas, target)} />;
}

export function DayView({ view, days, todayKey, only, anchors = true, smart, ideas = [] }: { view: TripView; days: Day[]; todayKey: string; only?: string; anchors?: boolean; smart?: SmartRows; ideas?: Idea[] }) {
  const colors = cityColors(view);
  if (!days.length) {
    return (
      <div className={styles.empty}>
        <FlashStatus kind="deleted" tripId={view.trip.id} message={FLASH_MESSAGE.deleted} />
        {view.permissions.canEdit ? (
          <>
            <p className={styles.emptyTitle}>Start with your flights.</p>
            <p>Booked or not, add the flights first. The app works out which nights you need a bed, in local time.</p>
            <p>
              <Link className={formStyles.primaryLink} href={`/trips/${view.trip.id}/add?type=flight`}>
                Add a flight
              </Link>
            </p>
          </>
        ) : (
          <p className={styles.emptyTitle}>Nothing here yet.</p>
        )}
      </div>
    );
  }
  return (
    <>
      <FlashStatus kind="deleted" tripId={view.trip.id} message={FLASH_MESSAGE.deleted} />
      <SmartFlashes tripId={view.trip.id} />
      {smart?.showIntro && <TipsIntro />}
      {groupFreeDays(days).filter((day) => !only || day.keys.includes(only)).map((day) => (
        <details key={day.key} id={anchors ? `day-${day.key}` : undefined} className={styles.day} open={Boolean(only) || day.keys[day.keys.length - 1] >= todayKey}>
          <summary>
            <span className={styles.date}>{day.header}</span>
            {day.place && <span className={styles.place}>{day.place}</span>}
            <TravelLines entries={day.entries} />
          </summary>
          {anchors && day.keys.slice(1).map((k) => <span key={k} id={`day-${k}`} />)}
          {day.summary && <p className={styles.change}>{day.summary}</p>}
          {day.isFree ? (
            <p className={styles.free}>{day.keys.length > 1 ? "Free days" : "Free day"}</p>
          ) : (
            <ul className={styles.entries}>
              {day.entries.map((e, i) => (
                <Entry key={`${e.kind}-${"itemId" in e ? e.itemId : e.key}-${i}`} entry={e} view={view} colors={colors} smart={smart} />
              ))}
            </ul>
          )}
          <DayIdeasFor view={view} days={days} day={day} ideas={ideas} todayKey={todayKey} />
        </details>
      ))}
    </>
  );
}
