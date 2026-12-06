import { z } from "zod";
import type { ItemFormValues } from "@/domain/import/item-form";

const FIRST_YEAR = 2000;
const LAST_YEAR = 2100;

function isRealDate(text: string): boolean {
  const [year, month, day] = text.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  return year >= FIRST_YEAR && year <= LAST_YEAR && d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isRealDate);

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const place = z.string().trim().min(1).max(120).optional().catch(undefined);

const Prefill = z.object({
  type: z.enum(["flight", "stay", "plan", "transfer"]),
  city: place,
  checkIn: date.optional().catch(undefined),
  checkOut: date.optional().catch(undefined),
  from: place,
  to: place,
  date: date.optional().catch(undefined),
  start: clock.optional().catch(undefined),
  end: clock.optional().catch(undefined),
});

const ADD_FOCUS = ["departs", "flightNumber"] as const;

export type AddFocus = (typeof ADD_FOCUS)[number];

export function focusFromQuery(query: Record<string, string | string[] | undefined>): AddFocus | undefined {
  const value = query.focus;
  return ADD_FOCUS.find((name) => name === value);
}

export function prefillFromQuery(query: Record<string, string | string[] | undefined>): ItemFormValues | undefined {
  const first = (key: string) => {
    const v = query[key];
    return typeof v === "string" ? v : undefined;
  };
  const parsed = Prefill.safeParse({ type: first("type"), city: first("city"), checkIn: first("checkIn"), checkOut: first("checkOut"), from: first("from"), to: first("to"), date: first("date"), start: first("start"), end: first("end") });
  if (!parsed.success) return undefined;
  const { type, city, checkIn, checkOut, from, to, date: day, start, end } = parsed.data;
  const fields: Record<string, string> = {};
  if (type === "stay") {
    if (city) fields.place = city;
    if (checkIn) fields.checkInDate = checkIn;
    if (checkOut) fields.checkOutDate = checkOut;
    if (start) fields.checkInTime = start;
    if (end) fields.checkOutTime = end;
  }
  if (type === "plan") {
    if (city) fields.place = city;
    if (day) fields.date = day;
    if (start) fields.starts = start;
  }
  if (type === "flight" || type === "transfer") {
    if (from) fields.from = from;
    if (to) fields.to = to;
    if (day) fields.date = day;
  }
  return { type, fields, seats: [], visibility: "everyone", visibleToUserIds: [], showAsBusy: false };
}
