import { cityDays, freeTime, isTravelDay } from "@/domain/ideas/ideas";
import type { Day } from "@/domain/time/days";
import { formatDayHeader } from "@/domain/time/format";
import { DateTime } from "@/domain/time/luxon";
import type { TripView } from "@/domain/visibility/project";
import type { DayChoice } from "./add-to-day";

export function dayChoice(view: TripView, days: Day[], city: string, key: string): DayChoice {
  const day = days.find((found) => found.key === key);
  return {
    key,
    label: formatDayHeader(DateTime.fromISO(key)),
    travel: day !== undefined && isTravelDay(day),
    times: freeTime(view, days, city, key).map((found) => ({ span: found.span, start: found.startLocal, end: found.endLocal })),
  };
}

export function dayChoicesFor(view: TripView, days: Day[], city: string, todayKey: string): DayChoice[] {
  return cityDays(days, city, todayKey).map((day) => dayChoice(view, days, city, day.key));
}
