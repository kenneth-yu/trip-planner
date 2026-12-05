"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { clockText } from "@/domain/time/clock";
import styles from "./connection.module.css";
import { clearSessionKeys, reloadForAccountChange } from "./session-keys";

export const NAVIGATION_FAILED = "navigation-failed";
export const PROBE_PATH = "/offline";
export const CUE_DELAY_MS = 400;
const BACKOFF_MEMORY_MS = 60000;

export function noConnectionLine(loadedAt: Date): string {
  return `No connection. Showing what loaded at ${clockText(loadedAt.getHours(), loadedAt.getMinutes())}.`;
}

export function nextProbeDelay(attempt: number): number {
  return Math.min(2000 * 2 ** attempt, 30000);
}

interface Connection {
  lost: () => void;
  shown: (at: number) => void;
  hold: () => () => void;
}

const ConnectionContext = createContext<Connection>({
  lost: () => undefined,
  shown: () => undefined,
  hold: () => () => undefined,
});

let channel: BroadcastChannel | null | undefined;

export function accountChannel(): BroadcastChannel | null {
  if (channel === undefined) channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("account");
  return channel;
}

export function announceAccountChange(): void {
  accountChannel()?.postMessage(1);
}

export function useConnection(): Connection {
  return useContext(ConnectionContext);
}

async function reachable(): Promise<boolean> {
  try {
    const response = await fetch(PROBE_PATH, { method: "HEAD", cache: "no-store", credentials: "omit" });
    return response.ok;
  } catch {
    return false;
  }
}

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [offline, setOffline] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [holds, setHolds] = useState(0);
  const [cue, setCue] = useState(false);

  const back = useRef(false);

  const lost = useCallback(() => {
    back.current = false;
    setOffline(true);
  }, []);

  const check = useCallback(async () => {
    if (back.current) return;
    back.current = true;
    if (await reachable()) {
      setOffline(false);
      router.refresh();
    } else {
      back.current = false;
      setAttempt((n) => n + 1);
    }
  }, [router]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data === NAVIGATION_FAILED) lost();
    };
    const listening = new AbortController();
    const { signal } = listening;
    window.addEventListener("offline", lost, { signal });
    window.addEventListener("online", () => setAttempt(-1), { signal });
    navigator.serviceWorker?.addEventListener("message", onMessage, { signal });
    accountChannel()?.addEventListener("message", () => reloadForAccountChange(clearSessionKeys, () => location.reload()), { signal });
    return () => listening.abort();
  }, [lost]);

  useEffect(() => {
    if (!offline) {
      const settled = window.setTimeout(() => setAttempt(0), BACKOFF_MEMORY_MS);
      return () => window.clearTimeout(settled);
    }
    const timer = window.setTimeout(() => void check(), nextProbeDelay(attempt));
    return () => window.clearTimeout(timer);
  }, [offline, attempt, check]);

  useEffect(() => {
    if (holds === 0) return;
    const timer = window.setTimeout(() => setCue(true), CUE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [holds]);

  const connection = useMemo<Connection>(
    () => ({
      lost,
      shown: (at) => setLoadedAt(at),
      hold: () => {
        setHolds((n) => n + 1);
        return () => {
          setHolds((n) => n - 1);
          setCue(false);
        };
      },
    }),
    [lost],
  );

  return (
    <ConnectionContext.Provider value={connection}>
      <div className={styles.slot}>
        <div role="status" className={offline ? styles.line : undefined}>
          {offline && (
            <>
              <span>{noConnectionLine(new Date(loadedAt ?? performance.timeOrigin))}</span>
              <button type="button" className={`quiet ${styles.retry}`} onClick={() => void check()}>
                Try again
              </button>
            </>
          )}
        </div>
      </div>
      {cue && holds > 0 && !offline && <div className={styles.cue} aria-hidden="true" />}
      {children}
    </ConnectionContext.Provider>
  );
}

export function PageShown({ at }: { at: number }) {
  const { shown } = useConnection();
  useEffect(() => shown(at), [shown, at]);
  return null;
}
