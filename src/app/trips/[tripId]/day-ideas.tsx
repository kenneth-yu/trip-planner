"use client";

import { lazy, Suspense, useState } from "react";
import Link from "@/app/ui/link";
import { useSaveAction } from "@/app/ui/connection/save";
import styles from "./days.module.css";
import type { DayChoice } from "./ideas/add-to-day";
import { ideaAction, type IdeaState } from "./ideas/actions";

const AddToDayForm = lazy(() => import("./ideas/add-to-day").then((found) => ({ default: found.AddToDayForm })));

export interface DayIdeaItem {
  id: string;
  title: string;
  second: string | null;
  onDate: string | null;
  time: string | null;
}

export interface DayIdeaGroup {
  city: string;
  anchor: string;
  day: DayChoice | null;
  shown: DayIdeaItem[];
  total: number;
}

const idle: IdeaState = { status: null, error: null, undo: null, day: null };

function AddToDay({ tripId, idea, day, label, action, pending, kept }: { tripId: string; idea: DayIdeaItem; day: DayChoice; label: string; action: (form: FormData) => void; pending: boolean; kept: FormData | null }) {
  const [open, setOpen] = useState(false);
  return (
    <details className={styles.addIdea} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        Add to {label}
        <span className={styles.hiddenText}> for {idea.title}</span>
      </summary>
      {open && (
        <Suspense fallback={null}>
          <AddToDayForm tripId={tripId} idea={{ id: idea.id, onDate: idea.onDate, time: idea.time }} days={[day]} action={action} pending={pending} kept={kept} chooseDay={false} />
        </Suspense>
      )}
    </details>
  );
}

export function DayIdeas({ tripId, addLabel, groups }: { tripId: string; addLabel: string | null; groups: DayIdeaGroup[] }) {
  const [state, action, pending, kept] = useSaveAction<IdeaState>(ideaAction, idle);
  if (groups.length === 0 && !state.status && !state.error) return null;
  return (
    <section className={styles.ideas}>
      <p role="status" className={state.status ? styles.ideasStatus : undefined}>
        {state.status}
        {state.status && state.day && (
          <>
            {" "}
            <Link href={`/trips/${tripId}?day=${state.day}`}>See the day</Link>
          </>
        )}
      </p>
      <p role="alert" className={styles.ideasError}>
        {state.error}
      </p>
      {groups.map((group) => (
        <div key={group.city}>
          <h3 className={styles.ideasHeading}>Ideas for {group.city}</h3>
          <ul className={styles.ideaList}>
            {group.shown.map((idea) => (
              <li key={idea.id} className={styles.idea}>
                <Link className={styles.ideaTitle} href={`/trips/${tripId}/ideas#idea-row-${idea.id}`}>
                  {idea.title}
                </Link>
                {idea.second && <span className={styles.sub}>{idea.second}</span>}
                {addLabel !== null && group.day !== null && <AddToDay tripId={tripId} idea={idea} day={group.day} label={addLabel} action={action} pending={pending} kept={kept} />}
              </li>
            ))}
          </ul>
          {group.total > group.shown.length && (
            <Link className={styles.ideasMore} href={`/trips/${tripId}/ideas#${group.anchor}`}>
              See all {group.total} ideas for {group.city}
            </Link>
          )}
        </div>
      ))}
    </section>
  );
}
