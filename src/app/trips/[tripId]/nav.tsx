"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "../../ui/page.module.css";

interface NavProps {
  tripId: string;
  canEdit: boolean;
  canManageSharing: boolean;
  inboxCount: number;
}

export function TripNav({ tripId, canEdit, canManageSharing, inboxCount }: NavProps) {
  const path = usePathname();
  const base = `/trips/${tripId}`;
  const primary = [
    { href: base, label: "Trip" },
    { href: `${base}/ideas`, label: "Ideas" },
    ...(canEdit ? [{ href: `${base}/add`, label: "Add" }] : []),
    { href: `${base}/deadlines`, label: "Deadlines" },
    ...(canEdit && inboxCount > 0 ? [{ href: `${base}/inbox`, label: `Inbox (${inboxCount})` }] : []),
  ];
  const more = [
    { href: `${base}/activity`, label: "Activity" },
    { href: `${base}/connect`, label: "Connect" },
    ...(canManageSharing ? [{ href: `${base}/share`, label: "Share" }] : []),
  ];
  const inMore = more.some((l) => l.href === path);
  return (
    <nav className={styles.nav} aria-label="Trip">
      {primary.map((l) => (
        <Link key={l.href} href={l.href} aria-current={path === l.href ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
      <details key={path} className={styles.more}>
        <summary aria-current={inMore ? "page" : undefined}>More</summary>
        <div className={styles.morePanel}>
          {more.map((l) => (
            <Link key={l.href} href={l.href} aria-current={path === l.href ? "page" : undefined}>
              {l.label}
            </Link>
          ))}
        </div>
      </details>
    </nav>
  );
}
