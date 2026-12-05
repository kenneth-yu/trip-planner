"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import styles from "./marks.module.css";

export interface Scrollable {
  scrollIntoView(options: ScrollIntoViewOptions): void;
}

export interface Marker extends Scrollable {
  closest(selector: string): Scrollable | null;
  getClientRects(): { length: number };
}

const revealedOnThisPage = new Set<string>();

export function revealRow(marker: Marker, itemId: string, reduced: boolean, revealed: Set<string>): void {
  if (revealed.has(itemId) || marker.getClientRects().length === 0) return;
  revealed.add(itemId);
  (marker.closest("li") ?? marker).scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
}

export function AddedMarker({ itemId }: { itemId: string }) {
  const added = useSearchParams().get("added");
  const ref = useRef<HTMLSpanElement>(null);
  const shown = added === itemId;

  useEffect(() => {
    if (!shown || !ref.current) return;
    revealRow(ref.current, itemId, window.matchMedia("(prefers-reduced-motion: reduce)").matches, revealedOnThisPage);
  }, [shown, itemId]);

  if (!shown) return null;
  return (
    <span ref={ref} className={styles.added}>
      Added
    </span>
  );
}
