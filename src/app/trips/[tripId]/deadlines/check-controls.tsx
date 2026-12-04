"use client";

import { useState } from "react";
import styles from "../../../ui/page.module.css";
import { restoreCheckAction } from "./actions";

const FIRST_WORDS = 8;

export function startOf(sentence: string): string {
  return sentence.split(/\s+/).slice(0, FIRST_WORDS).join(" ").replace(/[.,:;]+$/, "");
}

export function ShowAgain({ tripId, anchor }: { tripId: string; anchor: string }) {
  const [phase, setPhase] = useState<"idle" | "working" | "back">("idle");
  const [failed, setFailed] = useState(false);

  async function restore() {
    setFailed(false);
    setPhase("working");
    const result = await restoreCheckAction({ tripId, anchor });
    setFailed(!result.ok);
    setPhase(result.ok ? "back" : "idle");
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
    </>
  );
}
