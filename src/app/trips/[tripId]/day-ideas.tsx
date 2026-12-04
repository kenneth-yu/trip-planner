"use client";

import { useActionState } from "react";
import Link from "next/link";
import styles from "./days.module.css";
import { AddToDayForm, type DayChoice } from "./ideas/add-to-day";
import { ideaAction, type IdeaState } from "./ideas/actions";

export interface DayIdeaItem {
  id: string;
  title: string;
  second: string | null;
  note: string;
  place: string | null;
  onDate: string | null;
  time: string | null;
}

export interface DayIdeaGroup {
  city: string;
  anchor: string;
  day: DayChoice;
  shown: DayIdeaItem[];
  total: number;
}

const idle: IdeaState = { status: null, error: null, undo: null, day: null };

export function DayIdeas({ tripId, dateLabel, groups, canEdit }: { tripId: string; dateLabel: string; groups: DayIdeaGroup[]; canEdit: boolean }) {
  const [state, action, pending] = useActionState<IdeaState, FormData>(ideaAction, idle);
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
                {canEdit && (
                  <details className={styles.addIdea}>
                    <summary>
                      Add to {dateLabel}
                      <span className={styles.hiddenText}> for {idea.title}</span>
                    </summary>
                    <AddToDayForm
                      tripId={tripId}
                      idea={{ id: idea.id, title: idea.title, note: idea.note, city: group.city, place: idea.place, onDate: idea.onDate, time: idea.time }}
                      days={[group.day]}
                      action={action}
                      pending={pending}
                      chooseDay={false}
                    />
                  </details>
                )}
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
