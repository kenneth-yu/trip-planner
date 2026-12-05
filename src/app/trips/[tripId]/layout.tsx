import { Fragment } from "react";
import type { Metadata } from "next";
import Link from "@/app/ui/link";
import { countWaiting } from "@/server/services/inbox-service";
import { loadAttentionCounts } from "@/server/services/attention-service";
import styles from "../../ui/page.module.css";
import { loadTripPage, syncGmailAfterOpen } from "@/server/web";
import { buildTripGrid, spanText, tripSpan } from "@/domain/timeline/trip-grid";
import { TripNav } from "./nav";
import { JoinedNotice } from "@/app/invite/joined-notice";
import { BackMark } from "@/app/ui/brand/brand";

function listOf(names: string[]): string {
  return names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export async function generateMetadata({ params }: Pick<LayoutProps<"/trips/[tripId]">, "params">): Promise<Metadata> {
  const { tripId } = await params;
  const { view } = await loadTripPage(tripId);
  return { title: view.trip.name };
}

export default async function TripLayout({ children, params }: LayoutProps<"/trips/[tripId]">) {
  const { tripId } = await params;
  const { view, ctx, user, requester } = await loadTripPage(tripId);
  syncGmailAfterOpen(ctx, tripId, requester, view.permissions.canEdit);
  const inboxCount = view.permissions.canEdit ? await countWaiting(ctx, tripId, requester) : 0;
  const counts = await loadAttentionCounts(ctx, view, requester);
  const nowMs = ctx.now().getTime();
  const span = tripSpan(view, nowMs);
  const route = buildTripGrid(view, nowMs)?.route ?? [];
  const others = view.travelers.filter((t) => t.name !== user.name).map((t) => t.name.split(" ")[0]);
  return (
    <main className={styles.trip}>
      <Link href="/" className={styles.back}>
        <BackMark />
        Your trips
      </Link>
      <h1 className={styles.hello}>{view.trip.name}</h1>
      {route.length > 1 && (
        <p className={`${styles.route} ${styles.wideOnly}`}>
          {route.map((city, i) => (
            <Fragment key={`${city}-${i}`}>
              {i > 0 && " "}
              <span className={styles.stop}>
                {i > 0 && <span className={styles.arrow}>→</span>}
                {city}
              </span>
            </Fragment>
          ))}
        </p>
      )}
      {span && (
        <p className={styles.span}>
          {spanText(span)}
          {others.length > 0 && ` · with ${listOf(others)}`}
        </p>
      )}
      <JoinedNotice tripId={tripId} />
      <TripNav tripId={tripId} canEdit={view.permissions.canEdit} canManageSharing={view.permissions.canManageSharing} inboxCount={inboxCount} fresh={counts?.fresh ?? 0} freshIsUrgent={counts?.freshIsUrgent ?? false} />
      {children}
    </main>
  );
}
