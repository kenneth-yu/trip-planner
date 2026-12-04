"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { markAttentionSeenAction } from "./deadlines/actions";
import { useSend } from "@/app/ui/connection/save";

export function MarkSeen({ tripId, unseen }: { tripId: string; unseen: number }) {
  const router = useRouter();
  const send = useSend();
  useEffect(() => {
    if (unseen === 0) return;
    let current = true;
    async function record() {
      const result = await send(() => markAttentionSeenAction({ tripId }));
      if (current && result.sent && result.value.ok) router.refresh();
    }
    void record();
    return () => {
      current = false;
    };
  }, [tripId, unseen, router, send]);
  return null;
}
