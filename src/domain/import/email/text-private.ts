import type { ItemPrivate } from "../../types";
import { extractPrivate } from "../patterns";

const READABLE_CODE = /^[A-Z0-9_]{5,}$/;

export function privateRows(text: string, travelerIds: string[]): ItemPrivate[] {
  const found = extractPrivate(text);
  if (found.confirmationCode !== undefined && !READABLE_CODE.test(found.confirmationCode)) delete found.confirmationCode;
  if (found.bookingReference !== undefined && !READABLE_CODE.test(found.bookingReference)) delete found.bookingReference;
  if (Object.keys(found).length === 0) return [];
  return [{ travelerId: travelerIds.length === 1 ? travelerIds[0] : null, ...found }];
}

export function hasLabelledCode(text: string): boolean {
  const found = extractPrivate(text);
  return found.confirmationCode !== undefined || found.bookingReference !== undefined;
}
