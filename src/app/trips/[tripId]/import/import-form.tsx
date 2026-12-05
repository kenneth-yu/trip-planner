"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "@/app/ui/link";
import pageStyles from "../../../ui/page.module.css";
import styles from "./import.module.css";
import { NotSavedLine } from "@/app/ui/connection/save";
import { useConnection } from "@/app/ui/connection/connection";

export interface DateDefaults {
  from: string | null;
  to: string | null;
}

export function ProblemAlert({ text, link }: { text: string; link?: { href: string; text: string } }) {
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    alert.current?.focus();
  }, [text]);
  return (
    <p ref={alert} role="alert" tabIndex={-1} className={pageStyles.warning}>
      {text}
      {link && (
        <>
          {" "}
          <Link href={link.href}>{link.text}</Link>
        </>
      )}
    </p>
  );
}

function useSubmit() {
  const [pending, setPending] = useState<string | null>(null);
  const [unsent, setUnsent] = useState(false);
  const { lost } = useConnection();
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    if (!navigator.onLine) {
      e.preventDefault();
      setUnsent(true);
      lost();
      return;
    }
    const submitter = e.nativeEvent instanceof SubmitEvent ? e.nativeEvent.submitter : null;
    setUnsent(false);
    setPending(submitter instanceof HTMLButtonElement ? submitter.value : "");
  };
  return { pending, unsent, onSubmit };
}

export function PasteForm({ action }: { action: string }) {
  const id = useId();
  const { pending, unsent, onSubmit } = useSubmit();
  return (
    <form method="post" action={action} encType="multipart/form-data" onSubmit={onSubmit} className={styles.form} aria-label="Paste a booking">
      <div className={styles.field}>
        <label htmlFor={`${id}-text`}>Paste a booking email or message</label>
        <textarea id={`${id}-text`} name="text" rows={6} autoComplete="off" spellCheck={false} aria-describedby={`${id}-text-hint`} />
        <p id={`${id}-text-hint`} className={pageStyles.muted}>
          Have a screenshot? Copy its text with Live Text (iPhone) or Lens (Android), then paste it here.
        </p>
      </div>
      <button type="submit" value="paste" disabled={pending !== null}>
        {pending !== null ? "Finding bookings" : "Find bookings"}
      </button>
      <p className={pageStyles.muted}>We read the booking details and keep nothing else.</p>
      <NotSavedLine shown={unsent} />
    </form>
  );
}

export function FileForm({ fileAction, linkAction, defaults }: { fileAction: string; linkAction: string | null; defaults: DateDefaults }) {
  const id = useId();
  const linkButton = useRef<HTMLButtonElement>(null);
  const { pending, unsent, onSubmit } = useSubmit();
  const hasDates = defaults.from !== null || defaults.to !== null;
  const datesHint = hasDates ? "Calendar events outside these dates are left out. Emails keep their own dates." : "Leave empty to bring in every calendar event.";
  return (
    <form method="post" action={fileAction} encType="multipart/form-data" onSubmit={onSubmit} className={styles.form} aria-label={linkAction ? "File or link import" : "File import"}>
      <div className={styles.field}>
        <label htmlFor={`${id}-file`}>Or choose a file (.eml or .ics)</label>
        <input id={`${id}-file`} type="file" name="file" accept=".eml,.ics,message/rfc822,text/calendar" aria-describedby={`${id}-file-hint`} />
        <p id={`${id}-file-hint`} className={pageStyles.muted}>
          {"A saved email or a calendar export, up to 2\u00a0MB."}
        </p>
      </div>
      <p className={styles.action}>
        <button type="submit" value="file" className="quiet" disabled={pending !== null}>
          {pending === "file" ? "Importing" : "Import file"}
        </button>
      </p>
      {linkAction && (
        <>
          <div className={styles.field}>
            <label htmlFor={`${id}-link`}>Calendar link</label>
            <input
              id={`${id}-link`}
              type="url"
              name="link"
              autoComplete="off"
              spellCheck={false}
              aria-describedby={`${id}-link-hint`}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing || !linkButton.current) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit(linkButton.current);
              }}
            />
            <p id={`${id}-link-hint`} className={pageStyles.muted}>
              Starts with https:// or webcal://. The app reads it once and does not keep it.
            </p>
          </div>
          <p className={styles.action}>
            <button ref={linkButton} type="submit" value="link" formAction={linkAction} className="quiet" disabled={pending !== null}>
              {pending === "link" ? "Importing" : "Import link"}
            </button>
          </p>
        </>
      )}
      <details className={styles.dates}>
        <summary className={pageStyles.summaryRow}>Only these dates</summary>
        <div className={styles.datesBody}>
          <div className={styles.field}>
            <label htmlFor={`${id}-from`}>From</label>
            <input id={`${id}-from`} type="date" name="from" defaultValue={defaults.from ?? ""} aria-describedby={`${id}-dates-hint`} />
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-to`}>To</label>
            <input id={`${id}-to`} type="date" name="to" defaultValue={defaults.to ?? ""} aria-describedby={`${id}-dates-hint`} />
          </div>
          <p id={`${id}-dates-hint`} className={pageStyles.muted}>
            {datesHint}
          </p>
        </div>
      </details>
      <NotSavedLine shown={unsent} />
    </form>
  );
}
