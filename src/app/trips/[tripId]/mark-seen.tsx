"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { markAttentionSeenAction } from "./deadlines/actions";

export function MarkSeen({ tripId, unseen }: { tripId: string; unseen: number }) {
  const router = useRouter();
  useEffect(() => {
    if (unseen === 0) return;
    let current = true;
    async function record() {
      const result = await markAttentionSeenAction({ tripId });
      if (current && result.ok) router.refresh();
    }
    void record();
    return () => {
      current = false;
    };
  }, [tripId, unseen, router]);
  return null;
}
