"use client";

import Link from "@/app/ui/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import styles from "./phone.module.css";
import { DAY_PANEL_ID } from "./day-panel";
import type { StripDay } from "@/domain/timeline/trip-grid";

const PLACES_KEPT = 50;
const places = new Map<string, number>();

function remember(url: string, scrollY: number): void {
  places.delete(url);
  places.set(url, scrollY);
  const oldest = places.keys().next();
  if (places.size > PLACES_KEPT && !oldest.done) places.delete(oldest.value);
}

const here = () => `${window.location.pathname}${window.location.search}`;

let traversalUrl: string | null = null;

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    traversalUrl = here();
  });
  document.addEventListener(
    "click",
    () => {
      traversalUrl = null;
    },
    true,
  );
}

function consumeTraversal(): boolean {
  const arrived = traversalUrl !== null && traversalUrl === here();
  traversalUrl = null;
  return arrived;
}

const RESTORE_WAIT_MS = 2000;
const USER_SCROLLS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

function restoreOnceTallEnough(url: string, top: number, strip: HTMLElement | null): void {
  const near = (y: number) => Math.abs(window.scrollY - y) <= 1;
  let ownPlace = window.scrollY;
  const attempt = () => {
    if (here() !== url) return true;
    window.scrollTo({ top, behavior: "auto" });
    ownPlace = window.scrollY;
    if (!near(top)) return false;
    strip?.setAttribute("data-scroll-restored", `${url}|${Math.round(window.scrollY)}`);
    return true;
  };
  if (attempt()) return;
  const observer = new ResizeObserver(() => {
    if (attempt()) stop();
  });
  const timer = window.setTimeout(() => stop(), RESTORE_WAIT_MS);
  const scrolledByPerson = () => {
    if (!near(ownPlace) && !near(top)) stop();
  };
  function stop(): void {
    observer.disconnect();
    window.clearTimeout(timer);
    window.removeEventListener("scroll", scrolledByPerson);
    for (const kind of USER_SCROLLS) window.removeEventListener(kind, stop, true);
  }
  observer.observe(document.body);
  window.addEventListener("scroll", scrolledByPerson, { passive: true });
  for (const kind of USER_SCROLLS) window.addEventListener(kind, stop, { capture: true, passive: true });
}

const CITY = [styles.city1, styles.city2, styles.city3, styles.city4, styles.city5];

export function DayStrip({ days, selectedKey }: { days: StripDay[]; selectedKey: string | null }) {
  const chosen = useRef<HTMLAnchorElement>(null);
  const strip = useRef<HTMLElement>(null);
  const search = useSearchParams().toString();
  const tapped = useRef<"same" | "other" | null>(null);
  const pinnedHeight = () => {
    const el = strip.current;
    return el && getComputedStyle(el).position === "sticky" ? el.offsetHeight : 0;
  };
  const shownUrl = useRef<string | null>(null);
  useEffect(() => {
    const native = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    const leaving = () => {
      tapped.current = null;
      if (shownUrl.current) remember(shownUrl.current, window.scrollY);
    };
    const scrolled = () => remember(here(), window.scrollY);
    const pagehide = () => {
      window.history.scrollRestoration = native;
    };
    const pageshow = (event: PageTransitionEvent) => {
      if (event.persisted) window.history.scrollRestoration = "manual";
    };
    window.addEventListener("popstate", leaving);
    window.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("pageshow", pageshow);
    return () => {
      window.removeEventListener("popstate", leaving);
      window.removeEventListener("scroll", scrolled);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("pageshow", pageshow);
      window.history.scrollRestoration = native;
    };
  }, []);
  useEffect(() => {
    const url = here();
    const arrived = consumeTraversal();
    const el = strip.current;
    let tap: typeof tapped.current = null;
    if (shownUrl.current !== url) {
      const changed = shownUrl.current !== null;
      shownUrl.current = url;
      tap = tapped.current;
      tapped.current = null;
      const restore = tap === null && (changed || arrived) ? places.get(url) : undefined;
      el?.removeAttribute("data-scroll-restored");
      if (restore !== undefined) restoreOnceTallEnough(url, restore, el);
    }
    if (el && chosen.current) el.scrollLeft = chosen.current.offsetLeft - (el.clientWidth - chosen.current.offsetWidth) / 2;
    const panel = document.getElementById(DAY_PANEL_ID);
    if (tap === "other" && panel) {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: panel.getBoundingClientRect().top + window.scrollY - pinnedHeight(), behavior: reduced ? "auto" : "smooth" });
    }
  }, [selectedKey, search]);
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const root = document.documentElement;
    const publish = () => {
      const height = `${pinnedHeight()}px`;
      root.style.setProperty("--strip-height", height);
      root.style.scrollPaddingTop = height;
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    window.addEventListener("resize", publish);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", publish);
      root.style.removeProperty("--strip-height");
      root.style.removeProperty("scroll-padding-top");
    };
  }, []);
  return (
    <nav ref={strip} className={styles.strip} aria-label="Days of the trip">
      {days.map((d) => {
        const isChosen = d.key === selectedKey;
        return (
          <Link
            key={d.key}
            ref={isChosen ? chosen : undefined}
            href={`?day=${d.key}`}
            scroll={false}
            onClick={(e) => {
              remember(here(), window.scrollY);
              const plain = e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
              const lands = new URL(`?day=${d.key}`, window.location.href);
              const moves = `${lands.pathname}${lands.search}` !== here();
              tapped.current = !plain ? null : !isChosen ? "other" : moves ? "same" : null;
            }}
            className={`${styles.chip} ${isChosen ? styles.chosen : ""} ${d.cityIndex !== null ? CITY[d.cityIndex % CITY.length] : ""}`}
            aria-current={isChosen ? "date" : undefined}
            aria-label={`${d.month ?? d.weekday} ${d.day}${d.month ? `, ${d.weekday}` : ""}${d.city ? `, sleeping in ${d.city}` : ""}${d.needsAttention ? ", needs a look" : ""}`}
          >
            {d.month ?? d.weekday}{" "}
            <b>{d.day}</b>
            <span className={styles.bar} />
            <span className={styles.dots}>
              {d.busy && <span className={styles.dot} />}
              {d.needsAttention && <span className={styles.warn} />}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
