"use client";

import { useEffect, useState } from "react";
import styles from "../ui/page.module.css";
import { clearOneTimeNotice } from "./notice-actions";
import { useSend } from "@/app/ui/connection/save";

export function OneTimeNotice({ text }: { text: string | null }) {
  const [shown] = useState(text);
  const send = useSend();
  useEffect(() => {
    if (text) void send(() => clearOneTimeNotice());
  }, [text, send]);
  if (!shown) return null;
  return (
    <p role="status" className={styles.page} style={{ paddingBottom: 0 }}>
      {shown}
    </p>
  );
}
