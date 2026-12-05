"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./smart-line.module.css";
import { flagAction } from "./smart-actions";
import type { TipKind } from "@/domain/smarts/kinds";
import { NOT_SAVED, useSend } from "@/app/ui/connection/save";

export function TipButtons({ tripId, kind }: { tripId: string; kind: TipKind }) {
  const router = useRouter();
  const send = useSend();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  async function hide() {
    setBusy(true);
    setFailed("");
    const sent = await send(() => flagAction({ tripId, kind }));
    const text = sent.sent ? sent.value : NOT_SAVED;
    setBusy(false);
    setFailed(text);
    if (!text) router.refresh();
  }
  return (
    <div className={styles.actions}>
      <button type="button" className={styles.action} disabled={busy} onClick={hide}>
        Hide tips like this
      </button>
      <span role="alert">{failed}</span>
    </div>
  );
}
