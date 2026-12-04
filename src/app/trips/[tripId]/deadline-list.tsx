"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import pageStyles from "../../ui/page.module.css";
import styles from "./check-actions.module.css";
import { markDeadlineDoneAction, restoreDeadlineAction } from "./deadlines/actions";
import { startOf } from "./deadlines/check-controls";
import { SectionTitle } from "./check-list";
import { keepHeldBy } from "./held-list";
import { deadlineDoneLabel } from "@/domain/deadlines/done-label";
import type { ListedDeadline } from "@/domain/deadlines/deadlines";
import { NOT_SAVED, NotSavedLine, useSend } from "@/app/ui/connection/save";

const FAILED = "That did not save. Try again.";

type Phase = "open" | "working" | "done" | "undoing";

function DeadlineRow({ tripId, line, canEdit, onHold }: { tripId: string; line: ListedDeadline; canEdit: boolean; onHold: (held: boolean) => void }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("open");
  const [problem, setProblem] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const buttons = useRef<HTMLDivElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const statusId = useId();
  const send = useSend();
  const label = deadlineDoneLabel(line.kind);
  const handled = phase === "done" || phase === "undoing";

  useEffect(() => {
    if (!moved.current) return;
    if (phase === "done") undo.current?.focus();
    if (phase === "open") buttons.current?.querySelector<HTMLElement>("button")?.focus();
  }, [phase]);

  async function markDone() {
    setProblem(null);
    setRestored(false);
    setPhase("working");
    const sent = await send(() => markDeadlineDoneAction({ tripId, deadlineId: line.id }));
    if (!sent.sent) {
      setProblem(NOT_SAVED);
      setPhase("open");
      return;
    }
    const result = sent.value;
    moved.current = result.ok;
    if (!result.ok) setProblem(FAILED);
    setPhase(result.ok ? "done" : "open");
    if (result.ok) {
      onHold(true);
      router.refresh();
    }
  }

  async function restore() {
    setProblem(null);
    setPhase("undoing");
    const sent = await send(() => restoreDeadlineAction({ tripId, deadlineId: line.id }));
    if (!sent.sent) {
      setProblem(NOT_SAVED);
      setPhase("done");
      return;
    }
    const result = sent.value;
    moved.current = result.ok;
    if (!result.ok) setProblem(FAILED);
    setRestored(result.ok);
    setPhase(result.ok ? "open" : "done");
    if (result.ok) {
      onHold(false);
      router.refresh();
    }
  }

  return (
    <div className={styles.check}>
      <span role="status" id={statusId} className={styles.muted}>
        {phase === "done" ? `Marked as ${label.toLowerCase()}.` : restored ? "Showing again." : ""}
      </span>
      <div className={handled ? pageStyles.muted : line.warning ? pageStyles.warning : undefined}>{line.sentence}</div>
      <div className={pageStyles.muted}>
        {line.exact}
        {line.needsConfirming && " · Check the booking terms"}
      </div>
      {handled ? (
        <button ref={undo} type="button" className={styles.undo} aria-describedby={statusId} disabled={phase === "undoing"} onClick={restore}>
          Undo
        </button>
      ) : (
        canEdit && (
          <div ref={buttons} className={styles.actions}>
            <button type="button" className={styles.action} aria-label={`${label}: ${startOf(line.sentence)}`} disabled={phase === "working"} onClick={markDone}>
              {label}
            </button>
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

export function keepHeldDeadlines(shown: ListedDeadline[], next: ListedDeadline[], held: Set<string>): ListedDeadline[] {
  return keepHeldBy(shown, next, held, (l) => l.id);
}

export function DeadlineSection({ tripId, canEdit, title, lines }: { tripId: string; canEdit: boolean; title: string; lines: ListedDeadline[] }) {
  const [given, setGiven] = useState(lines);
  const [shown, setShown] = useState(lines);
  const [held, setHeld] = useState<Set<string>>(new Set());
  if (given !== lines) {
    setGiven(lines);
    setShown(keepHeldDeadlines(shown, lines, held));
  }
  function hold(id: string, on: boolean) {
    setHeld((was) => {
      const next = new Set(was);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  if (shown.length === 0) return null;
  return (
    <section className={pageStyles.section}>
      <SectionTitle title={title} count={shown.filter((l) => !held.has(l.id)).length} />
      <ul className={pageStyles.list}>
        {shown.map((l) => (
          <li key={l.id}>
            <DeadlineRow tripId={tripId} line={l} canEdit={canEdit} onHold={(on) => hold(l.id, on)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DeadlineShowAgain({ tripId, deadlineId, sentence }: { tripId: string; deadlineId: string; sentence: string }) {
  const router = useRouter();
  const [phase, setPhase] = useState<"idle" | "working" | "back">("idle");
  const [failed, setFailed] = useState(false);
  const [unsent, setUnsent] = useState(false);
  const send = useSend();

  async function restore() {
    setFailed(false);
    setUnsent(false);
    setPhase("working");
    const sent = await send(() => restoreDeadlineAction({ tripId, deadlineId }));
    const ok = sent.sent && sent.value.ok;
    setUnsent(!sent.sent);
    setFailed(sent.sent && !ok);
    setPhase(ok ? "back" : "idle");
    if (ok) router.refresh();
  }

  return (
    <>
      <span role="status" className={pageStyles.muted}>
        {phase === "back" ? "Showing again." : ""}
      </span>
      {phase !== "back" && (
        <button type="button" className={pageStyles.textButton} aria-label={`Undo: ${startOf(sentence)}`} disabled={phase === "working"} onClick={restore}>
          Undo
        </button>
      )}
      {failed && (
        <p role="alert" className={pageStyles.warning}>
          {FAILED}
        </p>
      )}
      <NotSavedLine shown={unsent} />
    </>
  );
}
