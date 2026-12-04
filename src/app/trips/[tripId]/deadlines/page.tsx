import styles from "../../../ui/page.module.css";
import { loadTripPage } from "@/server/web";
import { loadAttention } from "@/server/attention";
import { loadAttentionCounts } from "@/server/services/attention-service";
import { AttentionPage } from "./attention-page";
import { MarkSeen } from "../mark-seen";
import { ShownAt } from "@/app/ui/connection/shown-at";

export default async function DeadlinesPage({ params }: PageProps<"/trips/[tripId]/deadlines">) {
  const { tripId } = await params;
  const { view, ctx, requester } = await loadTripPage(tripId);
  if (!view.permissions.canSeeDeadlines) return <p className={styles.muted}>The trip owner has not shared deadlines.</p>;
  const counts = await loadAttentionCounts(ctx, view, requester);
  return (
    <>
      <ShownAt />
      <div className={styles.narrow}>
        <MarkSeen tripId={tripId} unseen={counts?.fresh ?? 0} />
        <h1 className={styles.title}>Deadlines and checks</h1>
        <AttentionPage data={await loadAttention(ctx, view, requester)} tripId={tripId} />
      </div>
    </>
  );
}
