"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./smart-line.module.css";
import { hideTipKindAction, type SmartResult } from "./smart-actions";
import type { TipKind } from "@/domain/smarts/kinds";
import { NOT_SAVED, useSend } from "@/app/ui/connection/save";

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const send = useSend();
  async function run(act: () => Promise<SmartResult>) {
    setBusy(true);
    setFailed(null);
    const sent = await send(act);
    setBusy(false);
    if (!sent.sent) {
      setFailed(NOT_SAVED);
      return;
    }
    setFailed(sent.value.ok ? null : "That did not save. Try again.");
    if (sent.value.ok) router.refresh();
  }
  return { busy, failed, run };
}

function Failed({ failed }: { failed: string | null }) {
  return <span role="alert">{failed ?? ""}</span>;
}

export function TipButtons({ tripId, kind }: { tripId: string; kind: TipKind }) {
  const { busy, failed, run } = useAction();
  return (
    <div className={styles.actions}>
      <button type="button" className={styles.action} disabled={busy} onClick={() => run(() => hideTipKindAction({ tripId, kind }))}>
        Hide tips like this
      </button>
      <Failed failed={failed} />
    </div>
  );
}
