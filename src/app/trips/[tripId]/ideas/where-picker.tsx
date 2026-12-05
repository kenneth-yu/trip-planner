"use client";

import { useId, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { choiceLabel, choiceWhere, filterChoices, openingChoice, optionLabel, placesStatus, resolveText, type PlaceOption, type WhereChoice } from "@/domain/ideas/where-options";
import pageStyles from "../../../ui/page.module.css";
import styles from "./ideas.module.css";
import { lastWhereNow } from "./where-memory";

const subscribeNever = () => () => undefined;

function Chevron() {
  return (
    <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 8l5 5 5-5" />
    </svg>
  );
}

function Check() {
  return (
    <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 10.5l4 4 8-9" />
    </svg>
  );
}

const sameChoice = (a: WhereChoice, b: WhereChoice) => a.kind === b.kind && choiceWhere(a) === choiceWhere(b);

export function WherePicker({ tripId, options, own }: { tripId: string; options: PlaceOption[]; own: string | null }) {
  const remembered = useSyncExternalStore(subscribeNever, () => lastWhereNow(tripId), () => null);
  const [picked, setPicked] = useState<WhereChoice | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [moved, setMoved] = useState(false);
  const id = useId();
  const inputId = `${id}-where`;
  const listId = `${id}-places`;
  const hintId = `${id}-hint`;
  const chosen = picked ?? openingChoice(options, own, remembered);
  const choices = filterChoices(options, query);
  const shown = query ?? choiceLabel(chosen);
  const submitted = query === null ? chosen : resolveText(options, query);
  const optionId = (index: number) => `${id}-option-${index}`;

  const pick = (choice: WhereChoice) => {
    setPicked(choice);
    setQuery(null);
    setOpen(false);
    setMoved(false);
  };
  const show = () => {
    if (open) return;
    const at = choices.findIndex((c) => sameChoice(c, chosen));
    setActive(Math.max(at, 0));
    setMoved(false);
    setOpen(true);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        show();
        return;
      }
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((now) => (now + step + choices.length) % choices.length);
      setMoved(true);
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      const choice = choices[active];
      if (choice) pick(choice);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setQuery(null);
      setOpen(false);
    } else if (e.key === "Tab" && open && moved) {
      const choice = choices[active];
      if (choice) pick(choice);
    }
  };
  const onBlur = () => {
    if (query !== null) setPicked(resolveText(options, query));
    setQuery(null);
    setOpen(false);
    setMoved(false);
  };
  const hint = options.length === 0 ? "Type a place, or leave it as Anywhere." : "Pick a city on the trip, or type a place.";

  return (
    <div className={styles.picker}>
      <label htmlFor={inputId} className={styles.pickerLabel}>
        Where
      </label>
      <div className={styles.pickerBox}>
        <input
          id={inputId}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && choices[active] ? optionId(active) : undefined}
          aria-describedby={hintId}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={300}
          value={shown}
          onFocus={(e) => e.currentTarget.select()}
          onClick={show}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setMoved(false);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          onBlur={onBlur}
        />
        <span className={styles.chevron}>
          <Chevron />
        </span>
        <input type="hidden" name="where" value={choiceWhere(submitted)} />
      </div>
      <span id={hintId} className={pageStyles.muted}>
        {hint}
      </span>
      <ul id={listId} role="listbox" aria-label="Places" className={styles.listbox} hidden={!open}>
        {open &&
          choices.map((choice, index) => {
            const selected = sameChoice(choice, chosen);
            return (
              <li
                key={`${choice.kind}:${choiceWhere(choice)}`}
                id={optionId(index)}
                role="option"
                aria-selected={selected}
                data-active={index === active}
                className={`${styles.option} ${selected ? styles.optionChosen : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(choice)}
              >
                <span>{optionLabel(choice)}</span>
                {selected && <Check />}
              </li>
            );
          })}
      </ul>
      <span role="status" className={styles.hidden}>
        {open && query !== null && query.trim() !== "" ? placesStatus(choices.length) : ""}
      </span>
    </div>
  );
}
