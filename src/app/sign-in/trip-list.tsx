import Link from "@/app/ui/link";
import type { TripListEntry, TripListing } from "@/domain/timeline/trip-order";
import styles from "../ui/page.module.css";
import signInStyles from "./sign-in.module.css";
import accountStyles from "../account/account.module.css";
import { SignOutForm } from "@/app/sign-out/sign-out-form";
import { Lockup } from "@/app/ui/brand/brand";

function TripRows({ trips }: { trips: TripListEntry[] }) {
  return (
    <ul className={styles.list}>
      {trips.map((t) => (
        <li key={t.id} className={signInStyles.tripRow}>
          <div className={signInStyles.tripText}>
            <Link href={`/trips/${t.id}`} className={signInStyles.tripName}>
              {t.name}
            </Link>
            <span className={signInStyles.tripDates}>{t.detail}</span>
          </div>
          {t.role !== "viewer" && (
            <Link href={`/trips/${t.id}/settings`} className={signInStyles.settings} aria-label={`Settings for ${t.name}`}>
              Settings
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

export function TripList({ listing, signOut }: { listing: TripListing; signOut: () => Promise<void> }) {
  const { trips, past } = listing;
  return (
    <main className={styles.page}>
      <Lockup size="small" />
      {trips.length === 0 && past.length === 0 ? (
        <>
          <h1 className={styles.title}>No trips yet</h1>
          <Link href="/trips/new" className={signInStyles.primary}>
            New trip
          </Link>
        </>
      ) : (
        <>
          <h1 className={styles.title}>Your trips</h1>
          {trips.length > 0 && <TripRows trips={trips} />}
          <p className={styles.section}>
            <Link href="/trips/new">New trip</Link>
          </p>
          {past.length > 0 && (
            <section className={styles.section}>
              <h2 className={styles.sectionTitle}>Past trips</h2>
              <TripRows trips={past} />
            </section>
          )}
        </>
      )}
      <p className={styles.section}>
        <Link href="/account" className={accountStyles.link}>
          Your account
        </Link>
      </p>
      <p className={styles.section}>
        <Link href="/about" className={accountStyles.link}>
          About Seecha
        </Link>
      </p>
      <SignOutForm signOut={signOut}>
        <button type="submit" className={accountStyles.signOut}>
          Sign out
        </button>
      </SignOutForm>
    </main>
  );
}
