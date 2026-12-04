"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import styles from "../../../ui/page.module.css";
import { decideEntry } from "../actions";
import { placeHint } from "../add/actions";
import type { ItemFormValues } from "@/app/ui/item-form/item-form";
import { emptyFormState, type FormState } from "@/app/ui/item-form/form-state";
import { useResults } from "./result";
import { caseOf, changeLines, disagreementLegend, fixFieldFor, type Case } from "./suggest";
import type { InboxEntry } from "@/server/services/inbox-service";
import { NotSaved, useSaveAction } from "@/app/ui/connection/save";

const ItemForm = dynamic(() => import("@/app/ui/item-form/item-form").then((m) => m.ItemForm));

interface Props {
  tripId: string;
  entry: InboxEntry;
  travelers: { id: string; name: string }[];
  initial: ItemFormValues;
}

type Mode = { kind: "decide" } | { kind: "edit"; focus: string | null };

const fieldset = { border: 0, padding: 0, margin: "8px 0" };
const row = { display: "flex", alignItems: "center", gap: 8, minHeight: 44 };

export function EntryForm({ tripId, entry, travelers, initial }: Props) {
  const { show } = useResults();
  const [mode, setMode] = useState<Mode>({ kind: "decide" });
  const [confirmedSame, setConfirmedSame] = useState(false);
  const [needs, setNeeds] = useState<string | null>(null);
  const [doing, setDoing] = useState<string | null>(null);
  const lines = entry.match ? changeLines(entry.proposed.type, entry.match.differences) : [];
  const [used, setUsed] = useState<Record<string, boolean>>(() => Object.fromEntries(lines.map((l) => [l.field, l.used])));
  const shape: Case = caseOf(entry);
  const sameBooking = shape === "same_booking";
  const asChange = shape === "change" || sameBooking || (shape === "possible" && confirmedSame);
  const keepFirst = sameBooking && (entry.match?.keepIsFuller ?? false);
  const title = entry.match?.title ?? entry.proposed.title;
  const nothingUsed = lines.length > 0 && lines.every((l) => !used[l.field]);

  const [, decide, pending, kept] = useSaveAction<null>(async (_state, form) => {
    const result = await decideEntry(form);
    setNeeds(result.kind === "needs_choice" ? result.message : null);
    if (result.kind === "done") show(result.outcome);
    setDoing(null);
    return null;
  }, null);

  function submit(form: FormData) {
    setDoing(String(form.get("action")));
    decide(form);
  }

  async function submitEdited(_prev: FormState, form: FormData): Promise<FormState> {
    const result = await decideEntry(form);
    if (result.kind === "done") {
      show(result.outcome);
      return emptyFormState;
    }
    if (result.kind === "edit_failed") return { errors: result.errors, message: result.message, values: result.values };
    return { errors: {}, message: result.message, values: [] };
  }

  if (mode.kind === "edit") {
    const updates = shape === "repeat" || asChange;
    return (
      <ItemForm
        tripId={tripId}
        travelers={travelers}
        members={[]}
        initial={initial}
        action={submitEdited}
        hint={placeHint}
        canChangeSharing={false}
        submitLabel={updates ? `Update ${title}` : "Add"}
        backLabel="Cancel"
        backHref={`/trips/${tripId}/inbox`}
        onCancel={() => setMode({ kind: "decide" })}
        extraFields={{ entryId: entry.id, action: updates ? "updateEdited" : "addEdited" }}
        typeLegend="This is a:"
        focusType={mode.focus === null}
        focusField={mode.focus ?? undefined}
      />
    );
  }

  const edit = (focus: string | null) => setMode({ kind: "edit", focus });
  const label = (action: string, idle: string, busy: string) => (pending && doing === action ? busy : idle);
  const problems = [...entry.proposed.problems.map((p) => ({ text: p, focus: fixFieldFor(p, entry.proposed.type), warn: true })), ...entry.unparsed.map((u) => ({ text: `Could not read: “${u}”`, focus: null, warn: false }))];

  return (
    <form action={submit}>
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="entryId" value={entry.id} />
      {sameBooking && <p>Looks like {title}, which you already have.</p>}
      {shape === "change" && (lines.length > 0 ? <p>This looks like a change to {title}, already on the trip.</p> : <p>Already on the trip as {title}. This adds details to it.</p>)}
      {shape === "possible" && !confirmedSame && <p>Is this {title}, already on the trip?</p>}
      {shape === "possible" && confirmedSame && (lines.length > 0 ? <p>This looks like a change to {title}, already on the trip.</p> : <p>Already on the trip as {title}. This adds details to it.</p>)}
      {shape === "repeat" && <p>Already on the trip as {title}. Nothing is different.</p>}
      {problems.map((problem) => (
        <div key={problem.text} className={styles.row}>
          <span className={problem.warn ? styles.warning : styles.muted}>{problem.text}</span>
          {shape !== "repeat" && (
            <button type="button" className="quiet" onClick={() => edit(problem.focus)}>
              Fix
            </button>
          )}
        </div>
      ))}
      {entry.differences.map((d) => (
        <fieldset key={d.field} style={fieldset}>
          <legend className={styles.muted}>{disagreementLegend(entry.proposed.type, d.field)}</legend>
          {d.values.map((v, i) => (
            <label key={i} style={{ ...row, marginRight: 16 }}>
              <input type="radio" name={`choice:${d.field}`} value={i} defaultChecked={d.preferred === i} required /> {v}
            </label>
          ))}
        </fieldset>
      ))}
      {asChange && lines.length > 0 && (
        <ul style={{ listStyle: "none", padding: 0, margin: "8px 0" }}>
          {lines.map((line) => (
            <li key={line.field} aria-label={line.aria}>
              <label style={row}>
                <input
                  type="checkbox"
                  name={`use:${line.field}`}
                  value="1"
                  checked={used[line.field] ?? line.used}
                  aria-label={`Use ${line.now}`}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    setUsed((u) => ({ ...u, [line.field]: checked }));
                  }}
                />
                <span>
                  {line.label} {line.was} → {line.now}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.row}>
        {keepFirst && (
          <button name="action" value="keep" disabled={pending} formNoValidate>
            {label("keep", "Same booking, keep the one I have", "Keeping")}
          </button>
        )}
        {asChange && !(keepFirst && nothingUsed) && (
          <button name="action" value={nothingUsed ? "keep" : "update"} className={keepFirst ? "quiet" : undefined} disabled={pending} formNoValidate={nothingUsed}>
            {nothingUsed ? label("keep", `Keep ${title} as it is`, "Keeping") : label("update", `Update ${title}`, "Updating")}
          </button>
        )}
        {shape === "possible" && !confirmedSame && (
          <button type="button" disabled={pending} onClick={() => setConfirmedSame(true)}>
            Yes, update it
          </button>
        )}
        {shape === "repeat" && (
          <button name="action" value="discard" disabled={pending} formNoValidate>
            {label("discard", "Discard", "Discarding")}
          </button>
        )}
        {shape === "new" && (
          <button name="action" value="add" disabled={pending}>
            {label("add", "Add", "Adding")}
          </button>
        )}
        {shape !== "new" && (
          <button name="action" value="add" className="quiet" disabled={pending}>
            {label("add", shape === "possible" && !confirmedSame ? "No, add it as new" : "Add as a new item", "Adding")}
          </button>
        )}
        <button type="button" className="quiet" disabled={pending} onClick={() => edit(null)}>
          Edit first
        </button>
        {sameBooking && !keepFirst && !nothingUsed && (
          <button name="action" value="keep" className="quiet" disabled={pending} formNoValidate>
            {label("keep", "Same booking, keep the one I have", "Keeping")}
          </button>
        )}
        {shape !== "repeat" && !sameBooking && (
          <button name="action" value="discard" className="quiet" disabled={pending} formNoValidate>
            {label("discard", "Discard", "Discarding")}
          </button>
        )}
      </div>
      {needs && <p className={styles.warning}>{needs}</p>}
      <NotSaved kept={kept} />
    </form>
  );
}
