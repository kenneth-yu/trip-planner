import Link from "@/app/ui/link";
import styles from "../ui/page.module.css";
import signInStyles from "./sign-in.module.css";
import accountStyles from "../account/account.module.css";
import { SignOutForm } from "@/app/sign-out/sign-out-form";

export function TripList({ trips, signOut }: { trips: { id: string; name: string; role: "owner" | "editor" | "viewer" }[]; signOut: () => Promise<void> }) {
  return (
    <main className={styles.page}>
      {trips.length === 0 ? (
        <>
          <h1 className={styles.title}>No trips yet</h1>
          <Link href="/trips/new" className={signInStyles.primary}>
            New trip
          </Link>
        </>
      ) : (
        <>
          <h1 className={styles.title}>Your trips</h1>
          <ul className={styles.list}>
            {trips.map((t) => (
              <li key={t.id} className={signInStyles.tripRow}>
                <Link href={`/trips/${t.id}`} className={signInStyles.tripName}>
                  {t.name}
                </Link>
                {t.role !== "viewer" && (
                  <Link href={`/trips/${t.id}/settings`} className={signInStyles.settings} aria-label={`Settings for ${t.name}`}>
                    Settings
                  </Link>
                )}
              </li>
            ))}
          </ul>
          <p className={styles.section}>
            <Link href="/trips/new">New trip</Link>
          </p>
        </>
      )}
      <p className={styles.section}>
        <Link href="/account" className={accountStyles.link}>
          Your account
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
