"use client";

import Link from "@/app/ui/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import styles from "./check-actions.module.css";
import { applyFixAction, undoFixAction } from "./smart-actions";
import { dismissCheckAction, restoreCheckAction } from "./deadlines/actions";
import { startOf } from "./deadlines/check-controls";
import type { ClientActions } from "@/domain/checks/actions";
import { NOT_SAVED, useSend } from "@/app/ui/connection/save";

type Phase = "open" | "working" | "fine" | "applied" | "undoing";

export const FAILED = "That did not save. Try again.";
export const STALE = "That changed since. Nothing was done.";

export interface CheckActionsProps {
  tripId: string;
  anchor: string;
  sentence: string;
  question?: string | null;
  actions: ClientActions;
  canEdit: boolean;
  showSentence?: boolean;
  onHold?: (held: boolean) => void;
}

export function CheckActions({ tripId, anchor, sentence, question = null, actions, canEdit, showSentence = false, onHold }: CheckActionsProps) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("open");
  const [applied, setApplied] = useState<{ done: string; activityId: string } | null>(null);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const statusId = useId();
  const send = useSend();

  useEffect(() => {
    if (!moved.current) return;
    if (phase === "fine" || phase === "applied") undo.current?.focus();
    if (phase === "open") buttons.current?.querySelector<HTMLElement>("a, button")?.focus();
  }, [phase]);

  const handled = phase === "fine" || phase === "applied" || phase === "undoing";
  const busy = phase === "working" || phase === "undoing";

  async function apply(index: number) {
    setProblem(null);
    setMessage("");
    setPhase("working");
    const sent = await send(() => applyFixAction({ tripId, anchor, index }));
    if (!sent.sent) {
      setProblem(NOT_SAVED);
      setPhase("open");
      return;
    }
    const result = sent.value;
    if (!result.ok) {
      setProblem(result.stale ? STALE : FAILED);
      setPhase("open");
      if (result.stale) {
        onHold?.(true);
        router.refresh();
      }
      return;
    }
    if (result.undoActivityId === null) {
      setPhase("open");
      router.refresh();
      return;
    }
    moved.current = true;
    onHold?.(true);
    setApplied({ done: result.done, activityId: result.undoActivityId });
    setPhase("applied");
    router.refresh();
  }

  async function undoApplied() {
    if (!applied) return;
    setProblem(null);
    setPhase("undoing");
    const sent = await send(() => undoFixAction({ tripId, activityId: applied.activityId }));
    if (!sent.sent) {
      setProblem(NOT_SAVED);
      setPhase("applied");
      return;
    }
    const result = sent.value;
    if (!result.ok) {
      setProblem(result.text);
      setPhase("applied");
      return;
    }
    moved.current = true;
    setMessage(result.text);
    setApplied(null);
    onHold?.(false);
    setPhase("open");
    router.refresh();
  }

  async function dismiss() {
    setProblem(null);
    setMessage("");
    setPhase("working");
    const sent = await send(() => dismissCheckAction({ tripId, anchor }));
    if (!sent.sent) {
      setProblem(NOT_SAVED);
      setPhase("open");
      return;
    }
    const result = sent.value;
    moved.current = result.ok;
    if (!result.ok) setProblem(FAILED);
    setPhase(result.ok ? "fine" : "open");
    if (result.ok) {
      onHold?.(true);
      router.refresh();
    }
  }

  async function restore() {
    setProblem(null);
    setPhase("undoing");
    const sent = await send(() => restoreCheckAction({ tripId, anchor }));
    if (!sent.sent) {
      setProblem(NOT_SAVED);
      setPhase("fine");
      return;
    }
    const result = sent.value;
    moved.current = result.ok;
    if (!result.ok) setProblem(FAILED);
    setPhase(result.ok ? "open" : "fine");
    if (result.ok) {
      onHold?.(false);
      router.refresh();
    }
  }

  const status = phase === "fine" ? "Marked as fine." : applied ? applied.done : message;
  return (
    <div className={styles.check}>
      <span role="status" id={statusId} className={styles.muted}>
        {status}
      </span>
      {showSentence && <div className={handled ? styles.muted : styles.sentence}>{sentence}</div>}
      {question && !handled && <p className={styles.question}>{question}</p>}
      {phase === "fine" && <div className={styles.muted}>Hidden for everyone on this trip.</div>}
      {handled ? (
        <button ref={undo} type="button" className={styles.undo} aria-describedby={statusId} disabled={phase === "undoing"} onClick={phase === "fine" ? restore : undoApplied}>
          Undo
        </button>
      ) : (
        canEdit &&
        (actions.fixes.length > 0 || actions.dismissLabel !== null) && (
          <div ref={buttons} className={styles.actions}>
            {actions.fixes.map((fix) =>
              fix.kind === "apply" ? (
                <button key={fix.label} type="button" className={styles.action} aria-label={`${fix.label}: ${startOf(sentence)}`} disabled={busy} onClick={() => apply(fix.index)}>
                  {fix.label}
                </button>
              ) : (
                <Link key={fix.label} href={fix.href} className={styles.action} aria-label={`${fix.label}: ${startOf(sentence)}`}>
                  {fix.label}
                </Link>
              ),
            )}
            {actions.dismissLabel !== null && (
              <button type="button" className={styles.action} aria-label={`${actions.dismissLabel}: ${startOf(sentence)}`} disabled={busy} onClick={dismiss}>
                {actions.dismissLabel}
              </button>
            )}
          </div>
        )
      )}
      {problem && (
        <p role="alert" className={styles.alert}>
          {problem}
        </p>
      )}
    </div>
  );
}
