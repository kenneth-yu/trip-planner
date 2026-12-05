"use client";

import { useSearchParams } from "next/navigation";
import styles from "./marks.module.css";

const revealed = new Set<string>();

export function AddedMarker({ itemId }: { itemId: string }) {
  return useSearchParams().get("added") === itemId ? (
    <span
      ref={(marker) => {
        requestAnimationFrame(() => {
          if (marker?.offsetParent && !revealed.has(itemId)) {
            revealed.add(itemId);
            marker.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
          }
        });
      }}
      className={styles.added}
    >
      Added
    </span>
  ) : null;
}
