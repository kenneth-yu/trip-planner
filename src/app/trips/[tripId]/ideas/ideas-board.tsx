"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "@/app/ui/link";
import { NotSaved, useSaveAction } from "@/app/ui/connection/save";
import pageStyles from "../../../ui/page.module.css";
import styles from "./ideas.module.css";
import { ideaAction, type IdeaState } from "./actions";
import { AddToDayForm, type DayChoice } from "./add-to-day";
import { rememberToken, type PlaceOption } from "@/domain/ideas/where-options";
import { closesRow } from "./row-state";
import { rememberWhereNow } from "./where-memory";
import { WherePicker } from "./where-picker";

export interface IdeaRow {
  id: string;
  title: string;
  second: string | null;
  note: string;
  where: string;
  onDate: string | null;
  time: string | null;
  zoneName: string | null;
  visibility: "everyone" | "only_me" | "specific";
  visibleTo: string[];
  mine: boolean;
  days: DayChoice[];
}

export interface Person {
  userId: string;
  name: string;
}

export interface IdeaGroupData {
  title: string;
  anchor: string;
  ideas: IdeaRow[];
}

export interface DoneRow {
  id: string;
  title: string;
  doneText: string;
}

type Mode = "menu" | "edit" | "schedule";

const idle: IdeaState = { status: null, error: null, undo: null, day: null };

function Hidden({ tripId, ideaId, intent }: { tripId: string; ideaId?: string; intent: string }) {
  return (
    <>
      <input type="hidden" name="tripId" value={tripId} />
      {ideaId && <input type="hidden" name="ideaId" value={ideaId} />}
      <input type="hidden" name="intent" value={intent} />
    </>
  );
}

function Sharing({ idea, people }: { idea?: IdeaRow; people: Person[] }) {
  const [visibility, setVisibility] = useState<IdeaRow["visibility"]>(idea?.visibility ?? "everyone");
  const [chosen, setChosen] = useState<string[]>(idea?.visibleTo ?? []);
  const choices: { value: IdeaRow["visibility"]; label: string }[] = [
    { value: "everyone", label: "Everyone on the trip" },
    { value: "only_me", label: "Only me" },
    { value: "specific", label: "Pick people" },
  ];
  return (
    <fieldset className={styles.suggestions}>
      <legend>Who can see this</legend>
      {choices.map((choice) => (
        <label key={choice.value} className={styles.choice}>
          <input type="radio" name="visibility" value={choice.value} checked={visibility === choice.value} onChange={() => setVisibility(choice.value)} />
          <span>{choice.label}</span>
        </label>
      ))}
      {visibility === "specific" &&
        people.map((person) => (
          <label key={person.userId} className={styles.choice}>
            <input type="checkbox" name="visibleTo" value={person.userId} checked={chosen.includes(person.userId)} onChange={(e) => setChosen(e.target.checked ? [...chosen, person.userId] : chosen.filter((id) => id !== person.userId))} />
            <span>{person.name}</span>
          </label>
        ))}
    </fieldset>
  );
}

const NEEDS_DATE = "Add a date for that time.";

function Fields({ tripId, places, idea, people, sharing, focus = false, error = null }: { tripId: string; places: PlaceOption[]; idea?: IdeaRow; people: Person[]; sharing: boolean; focus?: boolean; error?: string | null }) {
  const dateInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (error === NEEDS_DATE) dateInput.current?.focus();
  }, [error]);
  const [date, setDate] = useState(idea?.onDate ?? "");
  const [time, setTime] = useState(idea?.time ?? "");
  const [title, setTitle] = useState(idea?.title ?? "");
  const [note, setNote] = useState(idea?.note ?? "");
  return (
    <>
      <label className={styles.field}>
        What
        <input name="title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} placeholder="Buy gold" autoFocus={focus} />
      </label>
      <WherePicker tripId={tripId} options={places} own={idea ? idea.where : null} />
      <fieldset className={styles.suggestions}>
        <legend>When</legend>
        <p className={pageStyles.muted}>Optional. Leave it empty if any day works.</p>
        <label className={styles.field}>
          Date
          <input ref={dateInput} type="date" name="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className={styles.field}>
          {idea?.zoneName ? `Time (${idea.zoneName} time)` : "Time"}
          <input type="time" name="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
      </fieldset>
      <label className={styles.field}>
        Note
        <textarea name="note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2} />
      </label>
      {sharing && <Sharing idea={idea} people={people} />}
    </>
  );
}

function Dots() {
  return (
    <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
      <circle cx="4" cy="10" r="1.8" />
      <circle cx="10" cy="10" r="1.8" />
      <circle cx="16" cy="10" r="1.8" />
    </svg>
  );
}

function Row({ tripId, places, idea, people, canEdit, open, onToggle, action, pending, error, kept }: { tripId: string; places: PlaceOption[]; idea: IdeaRow; people: Person[]; canEdit: boolean; open: boolean; onToggle: () => void; action: (form: FormData) => void; pending: boolean; error: string | null; kept: FormData | null }) {
  const [mode, setMode] = useState<Mode>("menu");
  const menuButton = useRef<HTMLButtonElement>(null);
  const panel = `idea-${idea.id}`;
  const openSchedule = () => {
    if (open && mode === "schedule") {
      onToggle();
      return;
    }
    setMode("schedule");
    if (!open) onToggle();
  };
  return (
    <li
      id={`idea-row-${idea.id}`}
      className={styles.row}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          onToggle();
          menuButton.current?.focus();
        }
      }}
    >
      <div className={styles.line}>
        {canEdit && (
          <form action={action}>
            <Hidden tripId={tripId} ideaId={idea.id} intent="done" />
            <button className={styles.iconButton} aria-label={`Mark ${idea.title} as done`} disabled={pending}>
              <span className={styles.box} />
            </button>
            <NotSaved kept={kept} />
          </form>
        )}
        <div className={styles.text}>
          {idea.title}
          {idea.second && <span className={styles.second}>{idea.second}</span>}
        </div>
        {canEdit && (
          <button
            ref={menuButton}
            type="button"
            className={styles.iconButton}
            aria-label={`More for ${idea.title}`}
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => {
              setMode("menu");
              onToggle();
            }}
          >
            <Dots />
          </button>
        )}
      </div>
      {canEdit && (
        <div className={styles.addToDay}>
          <button type="button" className="quiet" aria-expanded={open && mode === "schedule"} aria-controls={panel} onClick={openSchedule}>
            Add to a day<span className={styles.hidden}> for {idea.title}</span>
          </button>
        </div>
      )}
      {!canEdit && idea.note && <p className={pageStyles.muted}>{idea.note}</p>}
      {open && canEdit && (
        <div id={panel}>
          {canEdit && mode === "menu" && (
            <div className={styles.actions}>
              <button type="button" className="quiet" onClick={() => setMode("edit")} autoFocus>
                Edit
              </button>
              <form action={action} className={styles.deleteForm}>
                <Hidden tripId={tripId} ideaId={idea.id} intent="drop" />
                <button className={`quiet ${styles.deleteButton}`} disabled={pending}>
                  Delete
                </button>
                <NotSaved kept={kept} />
              </form>
            </div>
          )}
          {canEdit && mode === "edit" && (
            <form action={action}>
              <Hidden tripId={tripId} ideaId={idea.id} intent="edit" />
              <Fields tripId={tripId} places={places} idea={idea} people={people} sharing={idea.mine} error={error} />
              <button disabled={pending}>Save changes</button>
              <NotSaved kept={kept} />
            </form>
          )}
          {canEdit && mode === "schedule" && (
            <AddToDayForm
              tripId={tripId}
              idea={{ id: idea.id, onDate: idea.onDate, time: idea.time }}
              days={idea.days}
              action={action}
              pending={pending}
              kept={kept}
              chooseDay
            />
          )}
        </div>
      )}
    </li>
  );
}

export function IdeasBoard({ tripId, groups, done, canEdit, people, places, startAdding = false }: { tripId: string; groups: IdeaGroupData[]; done: DoneRow[]; canEdit: boolean; people: Person[]; places: PlaceOption[]; startAdding?: boolean }) {
  const [state, save, pending, kept] = useSaveAction<IdeaState>(ideaAction, idle);
  const addedAt = useRef<string | null>(null);
  const action = (form: FormData) => {
    const where = form.get("where");
    addedAt.current = form.get("intent") === "add" && typeof where === "string" ? rememberToken(places, where) : null;
    save(form);
  };
  useEffect(() => {
    if (!closesRow(state)) return;
    rememberWhereNow(tripId, addedAt.current);
    addedAt.current = null;
  }, [state, tripId]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(startAdding && canEdit);
  const toggle = (id: string) => setOpenId((now) => (now === id ? null : id));
  const undoButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (state.status && state.undo) undoButton.current?.focus();
  }, [state]);
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    if (closesRow(state)) {
      setOpenId(null);
      setAdding(false);
    }
  }
  let status: ReactNode = state.status ?? "";
  if (state.status && state.day) {
    status = (
      <>
        {state.status} <Link href={`/trips/${tripId}?day=${state.day}`}>See the day</Link>
      </>
    );
  }
  if (state.status && state.undo) {
    status = (
      <>
        {state.status}{" "}
        <form action={action} style={{ display: "inline" }}>
          <Hidden tripId={tripId} ideaId={state.undo.ideaId} intent={state.undo.intent} />
          <button ref={undoButton} className="quiet" disabled={pending}>
            Undo
          </button>
          <NotSaved kept={kept} />
        </form>
      </>
    );
  }
  return (
    <div>
      <p role="status">{status}</p>
      <p role="alert" className={pageStyles.warning}>
        {state.error ?? ""}
      </p>
      {groups.length === 0 && <p className={pageStyles.muted}>No ideas yet. Add things you might do here, with or without a place. They show up on that city&apos;s days.</p>}
      {groups.map((group) => (
        <section key={group.title} id={group.anchor} className={styles.group}>
          <h3 className={pageStyles.sectionTitle}>{group.title}</h3>
          <ul className={styles.list}>
            {group.ideas.map((idea) => (
              <Row key={idea.id} tripId={tripId} places={places} idea={idea} people={people} canEdit={canEdit} open={openId === idea.id} onToggle={() => toggle(idea.id)} action={action} pending={pending} error={state.error} kept={kept} />
            ))}
          </ul>
        </section>
      ))}
      {canEdit && (
        <div>
          {adding ? (
            <form action={action}>
              <Hidden tripId={tripId} intent="add" />
              <Fields tripId={tripId} places={places} people={people} sharing focus error={state.error} />
              <button disabled={pending}>Add idea</button>
              <NotSaved kept={kept} />
            </form>
          ) : (
            <button type="button" className="quiet" onClick={() => setAdding(true)}>
              Add an idea
            </button>
          )}
        </div>
      )}
      {done.length > 0 && (
        <details className={styles.done}>
          <summary>Done ({done.length})</summary>
          <ul className={styles.list}>
            {done.map((row) => (
              <li key={row.id} className={`${styles.row} ${styles.doneRow}`}>
                <div>
                  <span>{row.title}</span> <span className={styles.second}>{row.doneText}</span>
                </div>
                {canEdit && (
                  <div className={styles.doneActions}>
                    <form action={action}>
                      <Hidden tripId={tripId} ideaId={row.id} intent="notdone" />
                      <button className="quiet" disabled={pending}>
                        Not done
                      </button>
                      <NotSaved kept={kept} />
                    </form>
                    <form action={action}>
                      <Hidden tripId={tripId} ideaId={row.id} intent="drop" />
                      <button className={`quiet ${styles.deleteButton}`} disabled={pending}>
                        Delete
                      </button>
                      <NotSaved kept={kept} />
                    </form>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
