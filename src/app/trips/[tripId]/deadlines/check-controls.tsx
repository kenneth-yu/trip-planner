"use client";

import { useState } from "react";
import styles from "../../../ui/page.module.css";
import { restoreCheckAction } from "./actions";
import { NotSavedLine, useSend } from "@/app/ui/connection/save";

const FIRST_WORDS = 8;

export function startOf(sentence: string): string {
  return sentence.split(/\s+/).slice(0, FIRST_WORDS).join(" ").replace(/[.,:;]+$/, "");
}

export function ShowAgain({ tripId, anchor }: { tripId: string; anchor: string }) {
  const [phase, setPhase] = useState<"idle" | "working" | "back">("idle");
  const [failed, setFailed] = useState(false);
  const [unsent, setUnsent] = useState(false);
  const send = useSend();

  async function restore() {
    setFailed(false);
    setUnsent(false);
    setPhase("working");
    const sent = await send(() => restoreCheckAction({ tripId, anchor }));
    const ok = sent.sent && sent.value.ok;
    setUnsent(!sent.sent);
    setFailed(sent.sent && !ok);
    setPhase(ok ? "back" : "idle");
  }

  return (
    <>
      <span role="status" className={styles.muted}>
        {phase === "back" ? "Showing again." : ""}
      </span>
      {phase !== "back" && (
        <button type="button" className={styles.textButton} disabled={phase === "working"} onClick={restore}>
          Show again
        </button>
      )}
      {failed && (
        <p role="alert" className={styles.warning}>
          That did not save. Try again.
        </p>
      )}
      <NotSavedLine shown={unsent} />
    </>
  );
}
