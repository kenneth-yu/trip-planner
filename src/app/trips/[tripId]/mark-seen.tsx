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
    async function record() {
      const result = await send(() => markAttentionSeenAction({ tripId }));
      if (result.sent && result.value.marked > 0) router.refresh();
    }
    void record();
  }, [tripId, unseen, router, send]);
  return null;
}
