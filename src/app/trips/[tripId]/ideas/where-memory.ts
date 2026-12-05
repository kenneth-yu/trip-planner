import { SESSION_KEY_PREFIX } from "@/app/ui/connection/session-keys";

type Memory = Pick<Storage, "getItem" | "setItem">;

export function lastWhereKey(tripId: string): string {
  return `${SESSION_KEY_PREFIX}last-idea-where:${tripId}`;
}

export function readLastWhere(store: Memory, tripId: string): string | null {
  try {
    return store.getItem(lastWhereKey(tripId));
  } catch {
    return null;
  }
}

export function writeLastWhere(store: Memory, tripId: string, token: string | null): void {
  if (token === null) return;
  try {
    store.setItem(lastWhereKey(tripId), token);
  } catch {
    return;
  }
}

export function lastWhereNow(tripId: string): string | null {
  return typeof window === "undefined" ? null : readLastWhere(window.sessionStorage, tripId);
}

export function rememberWhereNow(tripId: string, token: string | null): void {
  try {
    writeLastWhere(window.sessionStorage, tripId, token);
  } catch {
    return;
  }
}
