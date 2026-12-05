"use client";

import { useId, useState } from "react";
import styles from "./where-sleep.module.css";
import { useFlag, type Flag } from "./flag-dismiss";

export function WhyHint({ hint, why, flag, warn }: { hint: string; why?: string; flag?: Flag; warn?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const dismiss = useFlag(flag, hint);
  if (dismiss.hidden) return dismiss.instead;
  return (
    <div>
      <p className={warn ? styles.warning : styles.hint}>
        {hint}{" "}
        {why && (
          <button type="button" className={styles.why} aria-expanded={open} aria-controls={id} aria-label={`Why? ${hint}`} onClick={() => setOpen((o) => !o)}>
            Why?
          </button>
        )}
        {dismiss.gotIt}
      </p>
      {why && (
        <p id={id} className={styles.hint} hidden={!open}>
          {why}
        </p>
      )}
    </div>
  );
}
