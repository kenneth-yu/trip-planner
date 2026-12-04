"use client";

import { useEffect, useState } from "react";
import styles from "../ui/page.module.css";
import { dismissJoinedNotice } from "./notice-actions";
import { useSend } from "@/app/ui/connection/save";

export function JoinedBanner({ message }: { message: string }) {
  const [visible, setVisible] = useState(true);
  const send = useSend();
  useEffect(() => {
    const dismiss = () => {
      setVisible(false);
      void send(() => dismissJoinedNotice());
    };
    document.addEventListener("pointerdown", dismiss, { once: true });
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [send]);
  if (!visible) return null;
  return (
    <p role="status" className={styles.callout}>
      {message}
    </p>
  );
}
