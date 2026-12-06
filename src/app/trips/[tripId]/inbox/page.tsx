import Link from "@/app/ui/link";
import styles from "../../../ui/page.module.css";
import { loadTripPage } from "@/server/web";
import { listInbox } from "@/server/services/inbox-service";
import { formatClock, formatDayHeader, toLocal } from "@/domain/time/format";
import { buildFlightCard } from "@/domain/time/flight-card";
import { AddAllForm } from "./add-all-form";
import { EntryForm } from "./entry-form";
import { importedOutcome } from "./messages";
import { proposalToFormValues } from "./prefill";
import { InboxResults } from "./result";
import { ShownAt } from "@/app/ui/connection/shown-at";
import { CancelledEntry } from "./cancelled-entry";
import { gmailSyncPausedOn } from "@/server/services/gmail-sync-service";

const SOURCE: Record<string, string> = {
  google_calendar: "Google Calendar",
  ics: "Calendar file",
  email: "Email",
  manual: "Added by hand",
  assistant: "AI assistant",
  gmail: "Gmail",
};

export default async function InboxPage({ params, searchParams }: PageProps<"/trips/[tripId]/inbox">) {
  const { tripId } = await params;
  const { imported, matched, left } = await searchParams;
  const { ctx, user, requester, view } = await loadTripPage(tripId);
  if (!view.permissions.canEdit) return <p className={styles.muted}>Only editors review imports.</p>;
  const entries = await listInbox(ctx, tripId, requester);
  const clean = entries.filter((e) => e.clean).map((e) => e.id);
  const gmailPaused = await gmailSyncPausedOn(ctx, tripId, user.id);
  return (
    <>
      <ShownAt />
      <div className={styles.narrow}>
        {gmailPaused && (
          <p className={styles.muted}>
            Gmail sync is paused.{" "}
            <Link href={`/trips/${tripId}/import`} className={styles.tapLink}>
              Connect again
            </Link>
          </p>
        )}
        <InboxResults initial={importedOutcome(imported, matched, left)}>
          {clean.length > 0 && <AddAllForm tripId={tripId} entryIds={clean} />}
          {!entries.length && (
            <p className={styles.muted}>
              Nothing to review. Items from calendars and assistants arrive here first.
            </p>
          )}
          <p>
            <Link href={`/trips/${tripId}/import`} className={styles.tapLink}>
              Import bookings
            </Link>
          </p>
        <ul className={styles.list}>
          {entries.map((e) => {
            const p = e.proposed;
            const start = toLocal(p.start);
            const card = p.type === "flight" && p.flight?.fromAirport && p.flight.toAirport ? buildFlightCard({ id: e.id, ...p }, requester.homeZone) : null;
            return (
              <li key={e.id} id={`entry-${e.id}`}>
                {e.intent === "remove" && <p>Gmail says this booking was cancelled.</p>}
                <div>
                  <strong>{p.title}</strong> <span className={styles.muted}>{p.type}</span>
                </div>
                <div className={styles.muted}>
                  {card
                    ? `${formatDayHeader(start)}, ${card.depart.time} ${card.depart.place} to ${card.arrive.time} ${card.arrive.place}`
                    : `${formatDayHeader(start)}, ${p.startIsEstimated ? "from " : ""}${formatClock(start)}`}
                </div>
                <div className={styles.muted}>From {e.source === "gmail" ? SOURCE.gmail : e.label || SOURCE[e.source]}</div>
                {e.namesRemovedTraveler && <div className={styles.warning}>Someone on this was removed from the trip. They will be left off.</div>}
                {e.intent === "remove" ? (
                  <CancelledEntry tripId={tripId} entryId={e.id} title={p.title} />
                ) : (
                  <EntryForm tripId={tripId} entry={e} travelers={view.travelers} initial={proposalToFormValues(p, e.id, tripId, view.travelers, e.kept)} />
                )}
              </li>
            );
          })}
        </ul>
        </InboxResults>
      </div>
    </>
  );
}
