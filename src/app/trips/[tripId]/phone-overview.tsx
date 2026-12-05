"use client";

import Link from "@/app/ui/link";
import { useEffect, useRef, useState } from "react";
import styles from "./phone-overview.module.css";
import { DAY_PANEL_ID } from "./day-panel";
import { PlaneIcon } from "@/app/ui/plane-icon";
import type { OverviewRow, PhoneOverview } from "@/domain/timeline/trip-grid";

const CITY = [styles.city1, styles.city2, styles.city3, styles.city4, styles.city5];

function Ring() {
  return (
    <svg className={styles.ring} viewBox="0 0 10 10" aria-hidden="true" focusable="false">
      <circle cx="5" cy="5" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function nightLabel(row: OverviewRow, previous: OverviewRow | undefined): { text: string; className: string } | null {
  if (row.night === "city") return previous?.city !== row.city && row.sleeping ? { text: row.sleeping, className: styles.name } : null;
  if (row.night === "plane") return { text: "On the plane", className: `${styles.name} ${styles.muted}` };
  if (row.night === "unbooked") return { text: "Nowhere booked", className: `${styles.name} ${styles.warn}` };
  return null;
}

const cityClass = (index: number | null) => (index !== null && index >= 0 ? CITY[index % CITY.length] : null);

function Half({ city, before, after }: { city: number | null; before: number | null; after: number | null }) {
  const own = cityClass(city);
  if (!own) return <span className={styles.half} />;
  return <span className={`${styles.half} ${styles.bar} ${own} ${before !== city ? styles.first : ""} ${after !== city ? styles.last : ""}`} />;
}

function Bar({ row, previous, next }: { row: OverviewRow; previous: OverviewRow | undefined; next: OverviewRow | undefined }) {
  const evening = row.night === "city" ? row.cityIndex : null;
  return (
    <span className={styles.halves} aria-hidden="true">
      <Half city={row.morningCityIndex} before={previous?.night === "city" ? previous.cityIndex : null} after={evening} />
      <Half city={evening} before={row.morningCityIndex} after={next ? next.morningCityIndex : null} />
    </span>
  );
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
            const before = index === from ? undefined : rows[index - 1];
            const night = nightLabel(row, before);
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
                  <Bar row={row} previous={before} next={rows[index + 1]} />
                  <span className={styles.body} aria-hidden="true">
                    {night && <span className={night.className}>{night.text}</span>}
                    <span className={`${styles.line} ${row.line.kind === "free" ? styles.muted : ""}`}>
                      {row.today && <b className={styles.todayWord}>Today · </b>}
                      {row.line.kind === "check" && <Ring />}
                      {row.line.kind === "travel" && <PlaneIcon className={styles.plane} />}
                      {row.line.text}
                      {row.line.clocks && <span className={styles.clocks}>{` · clocks ${row.line.clocks}`}</span>}
                      {row.more > 0 && <span className={styles.more}>+{row.more}</span>}
                    </span>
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
