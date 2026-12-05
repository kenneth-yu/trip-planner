export const SESSION_KEY_PREFIX = "trip-planner:";

type KeyStore = Pick<Storage, "length" | "key" | "removeItem">;

export function clearTripPlannerKeys(store: KeyStore): void {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (key?.startsWith(SESSION_KEY_PREFIX)) keys.push(key);
  }
  for (const key of keys) store.removeItem(key);
}

export function clearSessionKeys(): void {
  try {
    clearTripPlannerKeys(window.sessionStorage);
  } catch {
    return;
  }
}

export function reloadForAccountChange(clear: () => void, reload: () => void): void {
  clear();
  reload();
}
