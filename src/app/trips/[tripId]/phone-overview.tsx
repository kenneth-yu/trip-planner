"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import styles from "./phone-overview.module.css";
import { DAY_PANEL_ID } from "./day-panel";
import type { OverviewRow, PhoneOverview } from "@/domain/timeline/trip-grid";

const CITY = [styles.city1, styles.city2, styles.city3, styles.city4, styles.city5];

function Ring() {
  return (
    <svg className={styles.ring} viewBox="0 0 10 10" aria-hidden="true" focusable="false">
      <circle cx="5" cy="5" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function Night({ row, previous, next }: { row: OverviewRow; previous: OverviewRow | undefined; next: OverviewRow | undefined }) {
  if (row.night === "city") {
    const starts = previous?.city !== row.city;
    const ends = next?.city !== row.city;
    const cityClass = row.cityIndex !== null && row.cityIndex >= 0 ? CITY[row.cityIndex % CITY.length] : "";
    return (
      <span className={`${styles.sleep} ${starts ? styles.first : ""} ${ends ? styles.last : ""}`} aria-hidden="true">
        <span className={`${styles.bar} ${cityClass}`} aria-hidden="true" />
        <span className={styles.name}>{starts ? row.city : ""}</span>
      </span>
    );
  }
  if (row.night === "plane") return <span className={`${styles.name} ${styles.muted}`} aria-hidden="true">On the plane</span>;
  if (row.night === "unbooked") return <span className={`${styles.name} ${styles.warn}`} aria-hidden="true">Nowhere booked</span>;
  return <span aria-hidden="true" />;
}

export function PhoneOverviewList({ overview, selectedKey }: { overview: PhoneOverview; selectedKey: string | null }) {
  const { rows, phase, start, visible } = overview;
  const [all, setAll] = useState(false);
  const [earlier, setEarlier] = useState(false);
  const [whole, setWhole] = useState(false);
  const tapped = useRef(false);
  useEffect(() => {
    if (!tapped.current) return;
    tapped.current = false;
    const frame = requestAnimationFrame(() => {
      const panel = document.getElementById(DAY_PANEL_ID);
      if (!panel) return;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      panel.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedKey]);
  if (!rows.length) return null;
  const from = phase === "after" || earlier ? 0 : start;
  const to = phase === "after" ? (whole ? rows.length : 0) : all ? rows.length : start + visible;
  const shown = rows.slice(from, to);
  const remaining = rows.length - start;
  return (
    <section className={styles.overview} aria-labelledby="trip-at-a-glance">
      <h2 id="trip-at-a-glance" className={styles.heading}>
        Trip at a glance
      </h2>
      {phase === "during" && start > 0 && !earlier && (
        <button type="button" className={styles.toggle} onClick={() => setEarlier(true)}>
          {start === 1 ? "Show 1 earlier day" : `Show ${start} earlier days`}
        </button>
      )}
      {phase === "after" && !whole && (
        <button type="button" className={styles.toggle} onClick={() => setWhole(true)}>
          Show the whole trip
        </button>
      )}
      {shown.length > 0 && (
        <ol className={styles.list}>
          {shown.map((row, i) => {
            const index = from + i;
            return (
              <li key={row.key}>
                <Link
                  href={`?day=${row.key}`}
                  scroll={false}
                  className={styles.row}
                  aria-current={row.key === selectedKey ? "date" : undefined}
                  onClick={(e) => {
                    tapped.current = row.key !== selectedKey && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
                  }}
                >
                  <span className={styles.srOnly}>{row.label}</span>
                  <span className={`${styles.date} ${row.today ? styles.today : ""}`} aria-hidden="true">
                    {row.date}
                  </span>
                  <Night row={row} previous={rows[index - 1]} next={rows[index + 1]} />
                  <span className={`${styles.line} ${row.line.kind === "free" ? styles.muted : ""}`} aria-hidden="true">
                    {row.today && <b>Today · </b>}
                    {row.line.kind === "check" && <Ring />}
                    {row.line.text}
                    {row.line.clocks && ` · clocks ${row.line.clocks}`}
                    {row.more > 0 && <span className={styles.more}>+{row.more}</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
      {phase !== "after" && remaining > visible && (
        <button type="button" className={styles.toggle} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer days" : `Show all ${remaining} days`}
        </button>
      )}
      {phase === "after" && whole && (
        <button type="button" className={styles.toggle} onClick={() => setWhole(false)}>
          Show fewer days
        </button>
      )}
    </section>
  );
}
