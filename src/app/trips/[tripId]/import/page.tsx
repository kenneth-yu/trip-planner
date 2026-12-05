import type { Metadata } from "next";
import Link from "@/app/ui/link";
import { notFound } from "next/navigation";
import styles from "../../../ui/page.module.css";
import importStyles from "./import.module.css";
import { appUrl } from "@/server/app-context";
import { importOAuthConfig, importPagePath } from "@/server/google/import-guard";
import { loadTripPage } from "@/server/web";
import { urlImportAvailable } from "@/server/import/ics-import";
import { emailImportAvailable } from "@/server/import/email-import";
import { defaultRange } from "@/domain/import/date-range";
import { toLocal } from "@/domain/time/format";
import { FileForm, PasteForm, ProblemAlert } from "./import-form";
import { problemFromQuery, problemText } from "./ics/problems";
import { emailProblemFromQuery, emailProblemText } from "./email/problems";
import { ShownAt } from "@/app/ui/connection/shown-at";

export const metadata: Metadata = { robots: { index: false, follow: false } };

function alertFor(query: Record<string, string | undefined>, tripId: string) {
  const email = emailProblemFromQuery(query);
  if (email === "no_bookings") return <ProblemAlert text={emailProblemText(email)} link={{ href: `/trips/${tripId}/add`, text: "Add it by hand" }} />;
  if (email) return <ProblemAlert text={emailProblemText(email)} />;
  const calendar = problemFromQuery(query);
  return calendar ? <ProblemAlert text={problemText(calendar)} /> : null;
}

export default async function ImportPage({ params, searchParams }: PageProps<"/trips/[tripId]/import">) {
  const { tripId } = await params;
  const query = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const { view } = await loadTripPage(tripId);
  if (!view.permissions.canEdit) notFound();
  const defaults = defaultRange(
    view.items.map((i) => toLocal(i.start).toISODate()),
    view.items.map((i) => toLocal(i.end).toISODate()),
  );
  const emailAction = `/trips/${tripId}/import/email`;
  const icsAction = `/trips/${tripId}/import/ics`;
  const googleLink = importOAuthConfig(appUrl()) ? importPagePath(tripId) : null;
  return (
    <>
      <ShownAt />
      <div className={styles.narrow}>
        <h2 className={styles.sectionTitle}>Bring in bookings</h2>
        <p>Everything you bring in waits in your review inbox. Nothing is added to the trip until you say so.</p>
        {alertFor(query, tripId)}
        {emailImportAvailable() && (
          <section className={styles.section}>
            <PasteForm action={emailAction} />
          </section>
        )}
        <section className={styles.section}>
          <FileForm fileAction={emailAction} linkAction={urlImportAvailable() ? icsAction : null} defaults={defaults} />
        </section>
        {googleLink && (
          <section className={styles.section}>
            <p>
              <Link href={googleLink} className={importStyles.rowLink}>
                Google Calendar
              </Link>
            </p>
            <p className={styles.muted}>Pick calendars and dates. Read only.</p>
          </section>
        )}
      </div>
    </>
  );
}
