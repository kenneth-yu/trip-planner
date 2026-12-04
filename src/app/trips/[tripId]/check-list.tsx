"use client";

import { useState } from "react";
import pageStyles from "../../ui/page.module.css";
import { CheckActions } from "./check-actions";
import type { ListedCheck } from "@/domain/checks/actions";

export function keepHeld(shown: ListedCheck[], next: ListedCheck[], held: Set<string>): ListedCheck[] {
  const out = [...next];
  shown.forEach((check, at) => {
    if (held.has(check.anchor) && !out.some((c) => c.anchor === check.anchor)) out.splice(Math.min(at, out.length), 0, check);
  });
  return out;
}

export function CheckList({ tripId, canEdit, checks, anchored }: { tripId: string; canEdit: boolean; checks: ListedCheck[]; anchored: boolean }) {
  const [given, setGiven] = useState(checks);
  const [shown, setShown] = useState(checks);
  const [held, setHeld] = useState<Set<string>>(new Set());
  if (given !== checks) {
    setGiven(checks);
    setShown(keepHeld(shown, checks, held));
  }
  function hold(anchor: string, on: boolean) {
    setHeld((was) => {
      const next = new Set(was);
      if (on) next.add(anchor);
      else next.delete(anchor);
      return next;
    });
  }
  return (
    <ul className={pageStyles.list}>
      {shown.map((c) => (
        <li key={c.anchor} id={anchored ? `check-${c.anchor}` : undefined} className={anchored ? pageStyles.checkLine : undefined}>
          <CheckActions tripId={tripId} anchor={c.anchor} sentence={c.sentence} question={c.question} actions={c.actions} canEdit={canEdit} showSentence onHold={(on) => hold(c.anchor, on)} />
        </li>
      ))}
    </ul>
  );
}
