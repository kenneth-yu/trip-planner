"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./check-actions.module.css";
import sleep from "./where-sleep.module.css";
import { flagAction } from "./smart-actions";
import { startOf } from "./start-of";
import { NOT_SAVED, useSend } from "@/app/ui/connection/save";

export interface Flag {
  tripId: string;
  anchor: string;
}

export const HIDDEN_FOR_MS = 10_000;

const SHOWN = 0;
const HIDDEN = 1;
const GONE = 2;
const BACK = 3;

export function useFlag(flag: Flag | undefined, line: string) {
  const router = useRouter();
  const send = useSend();
  const [phase, setPhase] = useState(SHOWN);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (phase !== HIDDEN) return;
    const timer = setTimeout(() => {
      setPhase(GONE);
      router.refresh();
    }, HIDDEN_FOR_MS);
    return () => clearTimeout(timer);
  }, [phase, router]);
  const act = (hide: boolean) => async () => {
    const sent = await send(() => flagAction({ ...flag, hide }));
    const text = sent.sent ? sent.value : NOT_SAVED;
    setProblem(text);
    if (!text) setPhase(hide ? HIDDEN : BACK);
  };
  const label = startOf(line);
  const alert = (
    <span role="alert" className={styles.alert}>
      {problem}
    </span>
  );
  return {
    hidden: phase === HIDDEN || phase === GONE,
    instead: phase === HIDDEN && (
      <p role="status" className={styles.muted}>
        Hidden.{" "}
        <button type="button" autoFocus className={sleep.quiet} aria-label={`Undo: ${label}`} onClick={act(false)}>
          Undo
        </button>
        {alert}
      </p>
    ),
    gotIt: flag && (
      <>
        <button type="button" autoFocus={phase === BACK} className={styles.action} aria-label={`Got it: ${label}`} onClick={act(true)}>
          Got it
        </button>
        {alert}
      </>
    ),
  };
}
