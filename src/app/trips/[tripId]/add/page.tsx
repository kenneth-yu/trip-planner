import { randomUUID } from "node:crypto";
import Link from "@/app/ui/link";
import { notFound } from "next/navigation";
import styles from "../../../ui/page.module.css";
import { loadTripPage } from "@/server/web";
import { listTripMembers } from "@/server/services/member-service";
import { ItemForm } from "@/app/ui/item-form/item-form";
import { addItem, placeHint } from "./actions";
import { focusFromQuery, prefillFromQuery } from "./prefill";
import { ShownAt } from "@/app/ui/connection/shown-at";
import { defaultTravelers } from "@/domain/people/personal";

export default async function AddPage({ params, searchParams }: PageProps<"/trips/[tripId]/add">) {
  const { tripId } = await params;
  const query = await searchParams;
  const initial = prefillFromQuery(query);
  const focusField = initial ? focusFromQuery(query) : undefined;
  const { ctx, requester, view } = await loadTripPage(tripId);
  if (!view.permissions.canEdit) notFound();
  const members = (await listTripMembers(ctx, tripId, requester)).filter((m) => m.userId !== view.viewerUserId);
  const all = view.travelers.map((t) => t.id);
  const picked = (type: "flight" | "stay" | "plan" | "transfer") => defaultTravelers(type, view.viewerTravelerId, all);
  const who = { travelers: view.travelers, picked: { flight: picked("flight"), stay: picked("stay"), plan: picked("plan"), transfer: picked("transfer") } };
  return (
    <>
      <ShownAt />
      <div className={styles.narrow}>
        <h2 className={styles.sectionTitle}>Add to trip</h2>
        <ItemForm
          tripId={tripId}
          travelers={view.travelers}
          members={members}
          initial={initial}
          focusField={focusField}
          resolveRoute
          who={who}
          action={addItem}
          hint={placeHint}
          defaultBooked={view.items.some((i) => i.booked)}
          canChangeSharing
          submission={randomUUID()}
          backHref={`/trips/${tripId}`}
        />
        <p className={styles.muted}>
          <Link href={`/trips/${tripId}/ideas?add=1`}>Not sure when yet? Save it as an idea</Link>
        </p>
        <p className={styles.muted}>
          <Link href={`/trips/${tripId}/import`}>Bring in bookings from a calendar</Link>
        </p>
      </div>
    </>
  );
}
