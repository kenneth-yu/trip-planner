"use client";

import { useState } from "react";
import styles from "../../../ui/page.module.css";
import { restoreCheckAction } from "./actions";
import { flagAction } from "../smart-actions";
import { NotSavedLine, useSend } from "@/app/ui/connection/save";

export function ShowAgain({ tripId, anchor, flag = false }: { tripId: string; anchor: string; flag?: boolean }) {
  const [phase, setPhase] = useState<"idle" | "working" | "back">("idle");
  const [failed, setFailed] = useState(false);
  const [unsent, setUnsent] = useState(false);
  const send = useSend();

  async function restore() {
    setFailed(false);
    setUnsent(false);
    setPhase("working");
    const sent = await send(async () => (flag ? (await flagAction({ tripId, anchor, hide: false })) === "" : (await restoreCheckAction({ tripId, anchor })).ok));
    const ok = sent.sent && sent.value;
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
