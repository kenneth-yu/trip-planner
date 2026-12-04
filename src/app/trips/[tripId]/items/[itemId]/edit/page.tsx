import { notFound } from "next/navigation";
import styles from "../../../../../ui/page.module.css";
import { loadTripPage } from "@/server/web";
import { keptCodesOn, viewerTravelerId } from "@/server/services/trip-service";
import { ItemForm } from "@/app/ui/item-form/item-form";
import { placeHint } from "../../../add/actions";
import { itemToFormValues } from "@/domain/import/item-form";
import { itemOf } from "../item-of";
import { itemHeading } from "../item-title";
import { editItem } from "./actions";
import { firstEmptyRequired } from "./first-required";
import { focusFieldFor } from "./focus-field";
import { ShownAt } from "@/app/ui/connection/shown-at";

export default async function EditItemPage({ params, searchParams }: PageProps<"/trips/[tripId]/items/[itemId]/edit">) {
  const { tripId, itemId } = await params;
  const { focus, booked } = await searchParams;
  const { ctx, requester, view } = await loadTripPage(tripId, `/trips/${tripId}/items/${itemId}/edit`);
  const item = itemOf(view, itemId);
  if (!item || !view.permissions.canEdit) notFound();
  const travelers = view.travelers.filter((t) => item.travelerIds.includes(t.id));
  const traveler = await viewerTravelerId(ctx, tripId, requester);
  const heading = itemHeading(item);
  const picked = item.travelerIds.length ? item.travelerIds : view.travelers.map((t) => t.id);
  const who = { travelers: view.travelers, picked: { flight: picked, stay: picked, plan: picked, transfer: picked } };
  const values = itemToFormValues(item, travelers, await keptCodesOn(ctx, tripId, requester, itemId));
  const initial = booked === "yes" && !item.booked ? { ...values, fields: { ...values.fields, booked: "yes" } } : values;
  return (
    <>
      <ShownAt />
      <div className={styles.narrow}>
        <h2 className={styles.sectionTitle}>Edit {heading}</h2>
        <ItemForm
          tripId={tripId}
          travelers={travelers}
          members={[]}
          initial={initial}
          who={who}
          action={editItem}
          hint={placeHint}
          canChangeSharing={false}
          submitLabel="Save changes"
          backLabel="Cancel"
          backHref={`/trips/${tripId}/items/${itemId}`}
          editing={{ itemId, title: heading, focusField: (booked === "yes" && !item.booked ? firstEmptyRequired(item) : null) ?? focusFieldFor(typeof focus === "string" ? focus : undefined, item, traveler) }}
        />
      </div>
    </>
  );
}
