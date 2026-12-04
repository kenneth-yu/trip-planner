"use client";

import { useState, useSyncExternalStore } from "react";
import pageStyles from "../../../ui/page.module.css";
import styles from "./share.module.css";
import { NotSaved, useSaveAction } from "@/app/ui/connection/save";
import {
  disableLinkAction,
  enableLinkAction,
  rotateLinkAction,
  setLinkDeadlinesAction,
  setViewerDeadlinesAction,
  type LinkRevealState,
  type SwitchState,
} from "./actions";

function subscribeNothing() {
  return () => undefined;
}

const noReveal: LinkRevealState = { url: null, error: null };
const noSwitch: SwitchState = { saved: false, error: null };

export async function revealLink(prev: LinkRevealState, form: FormData): Promise<LinkRevealState> {
  return form.get("intent") === "rotate" ? rotateLinkAction(prev, form) : enableLinkAction(prev, form);
}

function SwitchRow({ name, label, checked, hint, tripId, action, kept }: { name: string; label: string; checked: boolean; hint?: string; tripId: string; action: (form: FormData) => void; kept: FormData | null }) {
  return (
    <form action={action}>
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="on" value={String(!checked)} />
      <label className={styles.option}>
        <input key={String(checked)} type="checkbox" role="switch" name={name} checked={checked} aria-checked={checked} onChange={(e) => e.currentTarget.form?.requestSubmit()} />
        <span>
          {label} <span className={pageStyles.muted}>({checked ? "on" : "off"})</span>
          {hint && <span className={`${pageStyles.muted} ${styles.hint}`}>{hint}</span>}
        </span>
      </label>
      <NotSaved kept={kept} />
    </form>
  );
}

function RevealedLink({ url }: { url: string }) {
  const canShare = useSyncExternalStore(subscribeNothing, () => typeof navigator.share === "function", () => false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function copy() {
    setProblem(null);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (e) {
      setCopied(false);
      setProblem(e instanceof Error ? "Could not copy. Select the link and copy it." : "Could not copy.");
    }
  }
  async function share() {
    try {
      await navigator.share({ url });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) await copy();
    }
  }
  return (
    <div>
      <p className={pageStyles.muted}>You will not see this link again. Make a new link if you lose it.</p>
      <input className={styles.link} readOnly value={url} aria-label="Link for family and friends" onFocus={(e) => e.currentTarget.select()} />
      <div className={pageStyles.row}>
        <button type="button" onClick={copy}>
          Copy link
        </button>
        {canShare && (
          <button type="button" className="quiet" onClick={share}>
            Share
          </button>
        )}
      </div>
      <p role="status" className={pageStyles.muted}>
        {copied ? "Link copied." : ""}
      </p>
      {problem && (
        <p role="alert" className={pageStyles.warning}>
          {problem}
        </p>
      )}
    </div>
  );
}

export function LinkControls({ tripId, enabled, showsDeadlines }: { tripId: string; enabled: boolean; showsDeadlines: boolean }) {
  const [reveal, revealAction, revealing, revealKept] = useSaveAction(revealLink, noReveal);
  const [disabled, disable, , disableKept] = useSaveAction(disableLinkAction, noSwitch);
  const [deadlinesState, setDeadlines, , deadlinesKept] = useSaveAction(setLinkDeadlinesAction, noSwitch);
  const [confirmingAt, setConfirmingAt] = useState<LinkRevealState | null>(null);
  const confirming = confirmingAt === reveal;
  const url = reveal.url;
  const error = reveal.error ?? disabled.error;

  return (
    <div>
      <form action={enabled ? disable : revealAction}>
        <input type="hidden" name="tripId" value={tripId} />
        <input type="hidden" name="intent" value="enable" />
        <label className={styles.option}>
          <input key={String(enabled)} type="checkbox" role="switch" checked={enabled} aria-checked={enabled} onChange={(e) => e.currentTarget.form?.requestSubmit()} />
          <span>
            Anyone with the link can see this trip <span className={pageStyles.muted}>({enabled ? "on" : "off"})</span>
            <span className={`${pageStyles.muted} ${styles.hint}`}>They see times and places, never codes, seats or prices, and never anything you hid. Turning this off stops the link. Turning it on again makes a new one.</span>
          </span>
        </label>
        <NotSaved kept={enabled ? disableKept : revealKept} />
      </form>
      {error && (
        <p role="alert" className={pageStyles.warning}>
          {error}
        </p>
      )}
      {enabled && (
        <>
          {url ? <RevealedLink url={url} /> : <>
              <p>You saw this link when you made it. To send it to someone else, forward the message you sent it in.</p>
              <p className={pageStyles.muted}>A new link stops the current one working.</p>
            </>}
          <SwitchRow name="showsDeadlines" label="Show deadlines on the link" checked={showsDeadlines} tripId={tripId} action={setDeadlines} kept={deadlinesKept} />
          <p role="status" className={pageStyles.muted}>
            {deadlinesState.saved ? "Saved" : ""}
          </p>
          {deadlinesState.error && (
            <p role="alert" className={pageStyles.warning}>
              {deadlinesState.error}
            </p>
          )}
          {confirming ? (
            <form action={revealAction} className={styles.inline}>
              <input type="hidden" name="tripId" value={tripId} />
              <input type="hidden" name="intent" value="rotate" />
              <span>Make a new link? The current one stops working right away.</span>
              <button disabled={revealing} className={`quiet ${styles.danger}`}>
                Make new link
              </button>
              <button type="button" autoFocus onClick={() => setConfirmingAt(null)}>
                Keep
              </button>
              <NotSaved kept={revealKept} />
            </form>
          ) : (
            <button type="button" className="quiet" onClick={() => setConfirmingAt(reveal)}>
              Make a new link
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function ViewerDeadlines({ tripId, checked }: { tripId: string; checked: boolean }) {
  const [state, action, , kept] = useSaveAction(setViewerDeadlinesAction, noSwitch);
  return (
    <div>
      <SwitchRow name="viewersSeeDeadlines" label="Viewers see deadlines" checked={checked} tripId={tripId} action={action} kept={kept} />
      <p role="status" className={pageStyles.muted}>
        {state.saved ? "Saved" : ""}
      </p>
      {state.error && (
        <p role="alert" className={pageStyles.warning}>
          {state.error}
        </p>
      )}
    </div>
  );
}
