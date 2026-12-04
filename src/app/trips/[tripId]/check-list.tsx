"use client";

import { useState } from "react";
import pageStyles from "../../ui/page.module.css";
import { CheckActions } from "./check-actions";
import { keepHeldBy } from "./held-list";
import type { ListedCheck } from "@/domain/checks/actions";

export function keepHeld(shown: ListedCheck[], next: ListedCheck[], held: Set<string>): ListedCheck[] {
  return keepHeldBy(shown, next, held, (c) => c.anchor);
}

export function SectionTitle({ title, count }: { title: string; count: number }) {
  return (
    <h2 className={pageStyles.sectionTitle}>
      {title}
      {count > 0 && (
        <>
          {" "}
          <span className={pageStyles.count}>{count}</span>
        </>
      )}
    </h2>
  );
}

interface CheckListProps {
  tripId: string;
  canEdit: boolean;
  checks: ListedCheck[];
  anchored: boolean;
  title?: string;
  plainTitle?: boolean;
}

export function CheckList({ tripId, canEdit, checks, anchored, title, plainTitle = false }: CheckListProps) {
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
  if (title !== undefined && shown.length === 0) return null;
  const list = (
    <ul className={pageStyles.list}>
      {shown.map((c) => (
        <li key={c.anchor} id={anchored ? `check-${c.anchor}` : undefined} className={anchored ? pageStyles.checkLine : undefined}>
          <CheckActions tripId={tripId} anchor={c.anchor} sentence={c.sentence} question={c.question} actions={c.actions} canEdit={canEdit} showSentence onHold={(on) => hold(c.anchor, on)} />
        </li>
      ))}
    </ul>
  );
  if (title === undefined) return list;
  if (plainTitle) {
    return (
      <>
        <h2 className={pageStyles.sectionTitle}>{title}</h2>
        {list}
      </>
    );
  }
  return (
    <section className={pageStyles.section}>
      <SectionTitle title={title} count={shown.filter((c) => !held.has(c.anchor)).length} />
      {list}
    </section>
  );
}
