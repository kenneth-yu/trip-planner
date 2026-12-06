"use client";

import { useState } from "react";
import styles from "../../../ui/page.module.css";
import { decideCancelled } from "./cancelled-actions";
import { useResults } from "./result";
import { NotSaved, useSaveAction } from "@/app/ui/connection/save";

export function CancelledEntry({ tripId, entryId, title }: { tripId: string; entryId: string; title: string }) {
  const { show } = useResults();
  const [doing, setDoing] = useState<string | null>(null);
  const [, decide, pending, kept] = useSaveAction<null>(async (_state, form) => {
    show(await decideCancelled(form));
    setDoing(null);
    return null;
  }, null);
  const label = (action: string, idle: string, busy: string) => (pending && doing === action ? busy : idle);
  return (
    <form
      action={(form: FormData) => {
        setDoing(String(form.get("action")));
        decide(form);
      }}
    >
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="entryId" value={entryId} />
      <div className={styles.row}>
        <button name="action" value="delete" className="quiet" disabled={pending}>
          {label("delete", `Delete ${title}`, "Deleting")}
        </button>
        <button name="action" value="keep" className="quiet" disabled={pending}>
          {label("keep", `Keep ${title}`, "Keeping")}
        </button>
      </div>
      <NotSaved kept={kept} />
    </form>
  );
}
