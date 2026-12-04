"use client";

import Link from "@/app/ui/link";
import styles from "../../ui/item-form/item-form.module.css";
import { createTripAction, type NewTripState } from "./actions";
import { NotSaved, useSaveAction } from "@/app/ui/connection/save";

export function NewTripForm() {
  const [state, action, pending, kept] = useSaveAction<NewTripState>(createTripAction, { error: null, name: "" });
  return (
    <form action={action} className={styles.tripName} noValidate>
      <div className={styles.field} data-invalid={state.error ? "true" : undefined}>
        <label htmlFor="trip-name">Trip name</label>
        <input id="trip-name" name="name" defaultValue={state.name} placeholder="Japan and Hong Kong" autoComplete="off" autoCapitalize="words" maxLength={120} aria-invalid={state.error ? true : undefined} aria-describedby={state.error ? "trip-name-error" : undefined} />
        {state.error && (
          <p className={styles.error} id="trip-name-error" role="alert">
            {state.error}
          </p>
        )}
      </div>
      <div className={styles.submitBar}>
        <button type="submit" disabled={pending}>
          Create trip
        </button>
        <Link href="/" className={`${styles.back} ${styles.backTo}`}>
          Back to trips
        </Link>
      </div>
      <NotSaved kept={kept} />
    </form>
  );
}
