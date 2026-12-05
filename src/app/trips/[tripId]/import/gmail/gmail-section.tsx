"use client";

import { useActionState, useEffect, useId, useState } from "react";
import pageStyles from "../../../../ui/page.module.css";
import styles from "../import.module.css";
import { gmailSyncAction, type GmailActionState } from "./actions";
import { GMAIL_COPY } from "./copy";

export type GmailView = { kind: "off"; connected: boolean } | { kind: "no_dates"; on: boolean; connected: boolean } | { kind: "on"; text: string } | { kind: "paused"; text: string };

const IDLE: GmailActionState = { message: null, error: false };

const BUSY: Record<string, string> = { on: "Turning on", check: "Checking", stop: "Stopping", disconnect: "Disconnecting" };

export function GmailSection({ tripId, view, connectHref }: { tripId: string; view: GmailView; connectHref: string }) {
  const heading = useId();
  const [doing, setDoing] = useState<string | null>(null);
  const [state, dispatch, pending] = useActionState(async (previous: GmailActionState, form: FormData) => {
    const next = await gmailSyncAction(previous, form);
    setDoing(null);
    return next;
  }, IDLE);
  useEffect(() => {
    if (state.goTo) window.location.assign(state.goTo);
  }, [state.goTo]);
  const label = (action: string, idle: string) => (pending && doing === action ? BUSY[action] : idle);
  const button = (action: string, text: string, quiet: boolean) => (
    <button name="action" value={action} className={quiet ? "quiet" : undefined} disabled={pending} onClick={() => setDoing(action)}>
      {label(action, text)}
    </button>
  );
  return (
    <section className={pageStyles.section} aria-labelledby={heading}>
      <h3 id={heading} className={pageStyles.sectionTitle}>
        {GMAIL_COPY.heading}
      </h3>
      <form action={dispatch} className={styles.form}>
        <input type="hidden" name="tripId" value={tripId} />
        {view.kind === "no_dates" && (
          <>
            <p>{GMAIL_COPY.noDates}</p>
            {view.on && <div className={pageStyles.row}>{button("stop", GMAIL_COPY.stop, true)}</div>}
          </>
        )}
        {view.kind === "off" && (
          <>
            <p>{GMAIL_COPY.off}</p>
            <div className={pageStyles.row}>{button("on", GMAIL_COPY.turnOn, false)}</div>
            <p className={pageStyles.muted}>{GMAIL_COPY.offHint}</p>
          </>
        )}
        {view.kind === "paused" && (
          <>
            <p>{view.text}</p>
            <p>
              <a className={styles.filledLink} href={connectHref}>
                {GMAIL_COPY.connectAgain}
              </a>
            </p>
          </>
        )}
        {view.kind === "on" && (
          <>
            <p>{view.text}</p>
            <div className={pageStyles.row}>
              {button("check", GMAIL_COPY.checkNow, true)}
              {button("stop", GMAIL_COPY.stop, true)}
            </div>
          </>
        )}
        {(view.kind === "on" || view.kind === "paused" || view.connected) && <div className={pageStyles.row}>{button("disconnect", GMAIL_COPY.disconnect, true)}</div>}
        {state.message && (
          <p role={state.error ? "alert" : "status"} className={state.error ? pageStyles.warning : undefined}>
            {state.message}
          </p>
        )}
      </form>
    </section>
  );
}
