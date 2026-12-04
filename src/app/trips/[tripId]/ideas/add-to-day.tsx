"use client";

import { useState } from "react";
import styles from "./add-to-day.module.css";

export interface TimeChoice {
  span: string;
  start: string;
  end: string | null;
}

export interface DayChoice {
  key: string;
  label: string;
  times: TimeChoice[];
}

export interface AddToDayIdea {
  id: string;
  title: string;
  note: string;
  city: string | null;
  place: string | null;
  onDate: string | null;
  time: string | null;
}

const OTHER = "other";

export function AddToDayForm({ tripId, idea, days, action, pending, chooseDay }: { tripId: string; idea: AddToDayIdea; days: DayChoice[]; action: (form: FormData) => void; pending: boolean; chooseDay: boolean }) {
  const first = days.find((day) => day.key === idea.onDate) ?? (chooseDay ? undefined : days[0]);
  const [picked, setPicked] = useState<string | null>(first?.key ?? (chooseDay && idea.onDate !== null ? OTHER : null));
  const [otherDate, setOtherDate] = useState(first === undefined && idea.onDate !== null ? idea.onDate : "");
  const [start, setStart] = useState(idea.time ?? "");
  const [end, setEnd] = useState("");
  const chosen = days.find((day) => day.key === picked);
  const date = picked === OTHER ? otherDate : (chosen?.key ?? "");
  const pick = (key: string) => {
    setPicked(key);
    setEnd("");
  };
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="ideaId" value={idea.id} />
      <input type="hidden" name="intent" value="schedule" />
      <input type="hidden" name="title" value={idea.title} />
      <input type="hidden" name="note" value={idea.note} />
      <input type="hidden" name="city" value={idea.city ?? ""} />
      <input type="hidden" name="place" value={idea.place ?? ""} />
      <input type="hidden" name="date" value={date} />
      {chooseDay && (
        <fieldset className={styles.group}>
          <legend>Which day</legend>
          {days.map((day) => (
            <button key={day.key} type="button" className="quiet" aria-pressed={picked === day.key} onClick={() => pick(day.key)}>
              {day.label}
            </button>
          ))}
          <button type="button" className="quiet" aria-pressed={picked === OTHER} onClick={() => pick(OTHER)}>
            Other day
          </button>
        </fieldset>
      )}
      {picked === OTHER && (
        <label className={styles.field}>
          Date
          <input type="date" value={otherDate} onChange={(e) => setOtherDate(e.target.value)} required />
        </label>
      )}
      {chosen && (
        <fieldset className={styles.group}>
          <legend>Free time on {chosen.label}</legend>
          {chosen.times.length === 0 && <span className={styles.hint}>Nothing free for two hours in a row. Pick a time.</span>}
          {chosen.times.map((choice) => {
            const startTime = choice.start.slice(11);
            const endTime = choice.end ? choice.end.slice(11) : "";
            return (
              <button
                key={choice.start}
                type="button"
                className="quiet"
                aria-pressed={start === startTime && end === endTime}
                onClick={() => {
                  setStart(startTime);
                  setEnd(endTime);
                }}
              >
                {choice.span}
              </button>
            );
          })}
        </fieldset>
      )}
      <div className={styles.times}>
        <label className={styles.field}>
          Starts
          <input type="time" name="startTime" value={start} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label className={styles.field}>
          Ends
          <input type="time" name="endTime" value={end} onChange={(e) => setEnd(e.target.value)} />
          <span className={styles.hint}>Optional. One hour if blank.</span>
        </label>
      </div>
      <button disabled={pending}>Add</button>
    </form>
  );
}
