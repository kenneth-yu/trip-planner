"use client";

import Link from "@/app/ui/link";
import { usePathname } from "next/navigation";
import styles from "../../ui/page.module.css";
import { freshDisplay, freshLabel } from "@/domain/attention/counts";

interface NavProps {
  tripId: string;
  canEdit: boolean;
  canManageSharing: boolean;
  inboxCount: number;
  fresh: number;
  freshIsUrgent: boolean;
}

export function TripNav({ tripId, canEdit, canManageSharing, inboxCount, fresh, freshIsUrgent }: NavProps) {
  const path = usePathname();
  const base = `/trips/${tripId}`;
  const inbox = canEdit && inboxCount > 0 ? { href: `${base}/inbox`, label: `Inbox (${inboxCount})` } : null;
  const primary = [
    { href: base, label: "Trip", fresh: 0 },
    { href: `${base}/ideas`, label: "Ideas", fresh: 0 },
    ...(canEdit ? [{ href: `${base}/add`, label: "Add", fresh: 0 }] : []),
    { href: `${base}/deadlines`, label: "Deadlines", fresh },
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
        <Link key={l.href} href={l.href} aria-current={path === l.href ? "page" : undefined} aria-label={l.fresh ? freshLabel(l.fresh) : undefined}>
          {l.label}
          {l.fresh ? " " : null}
          {l.fresh ? (
            <span aria-hidden="true" className={freshIsUrgent ? `${styles.navCount} ${styles.navCountUrgent}` : styles.navCount}>
              {freshDisplay(l.fresh)}
            </span>
          ) : null}
        </Link>
      ))}
      {inbox && (
        <Link href={inbox.href} className={styles.inboxRow} aria-current={path === inbox.href ? "page" : undefined}>
          {inbox.label}
        </Link>
      )}
      <details key={path} className={styles.more}>
        <summary aria-current={inMore ? "page" : undefined} data-inbox={inbox ? "" : undefined} data-inbox-here={inbox && path === inbox.href ? "" : undefined}>
          More
          {inbox && <span className={styles.moreInbox}>, {inbox.label}</span>}
        </summary>
        <div className={styles.morePanel}>
          {inbox && (
            <Link href={inbox.href} className={styles.inboxMore} aria-current={path === inbox.href ? "page" : undefined}>
              {inbox.label}
            </Link>
          )}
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
