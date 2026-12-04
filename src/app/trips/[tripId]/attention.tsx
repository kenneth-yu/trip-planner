import Link from "@/app/ui/link";
import styles from "../../ui/page.module.css";
import { TRIP_PAGE_LIMIT, type Attention as AttentionData } from "@/server/attention";
import type { OpenCheck } from "@/server/services/check-service";
import { toListed } from "@/domain/checks/actions";
import { CheckList } from "./check-list";

function sentFrom(names: string[]): string {
  if (!names.length) return "Imported";
  return names.length === 1 ? `From ${names[0]}` : `From ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function InboxNotice({ data, tripId }: { data: AttentionData; tripId: string }) {
  if (data.pending === 0) return null;
  return (
    <Link className={styles.callout} href={`/trips/${tripId}/inbox`}>
      {data.pending === 1 ? "1 new item to look over" : `${data.pending} new items to look over`}
      <small>{sentFrom(data.pendingFrom)}. Nothing is added until you say so.</small>
    </Link>
  );
}

export function AttentionPanel({ data, tripId, checks, ideasOpen = 0 }: { data: AttentionData; tripId: string; checks: OpenCheck[]; ideasOpen?: number }) {
  const upcoming = data.deadlines.filter((l) => !l.passed && !l.done);
  const soon = upcoming.filter((l) => l.warning);
  const later = upcoming.filter((l) => !l.warning);
  const shownChecks = checks.slice(0, Math.max(0, TRIP_PAGE_LIMIT - soon.length));
  const more = later.length + checks.length - shownChecks.length + Math.max(0, soon.length - TRIP_PAGE_LIMIT);
  return (
    <>
      <InboxNotice data={data} tripId={tripId} />
      {(ideasOpen > 0 || data.canEdit) && (
        <p>
          <Link className={styles.panelLink} href={`/trips/${tripId}/ideas`}>
            {ideasOpen > 0 ? `Ideas: ${ideasOpen} open` : "Ideas"}
          </Link>
        </p>
      )}
      {(soon.length > 0 || shownChecks.length > 0) && (
        <section className={styles.panel}>
          {soon.length > 0 && (
            <ul className={styles.list}>
              {soon.slice(0, TRIP_PAGE_LIMIT).map((l) => (
                <li key={l.id}>
                  <div className={styles.warning}>{l.sentence}</div>
                  <div className={styles.muted}>{l.exact}</div>
                </li>
              ))}
            </ul>
          )}
          {shownChecks.length > 0 && (
            <>
              <h2 className={styles.sectionTitle}>Worth a look</h2>
              <CheckList tripId={tripId} canEdit={data.canEdit} checks={shownChecks.map(toListed)} anchored={false} />
            </>
          )}
          {more > 0 && (
            <p className={styles.muted}>
              <Link href={`/trips/${tripId}/deadlines`}>See {more} more</Link>
            </p>
          )}
        </section>
      )}
    </>
  );
}
