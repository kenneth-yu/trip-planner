import styles from "../../../ui/page.module.css";
import type { Attention as AttentionData } from "@/server/attention";
import { deadlineDoneLabel } from "@/domain/deadlines/done-label";
import { toListed } from "@/domain/checks/actions";
import { ShowAgain } from "./check-controls";
import { CheckList } from "../check-list";
import { DeadlineSection, DeadlineShowAgain } from "../deadline-list";
import { InboxNotice } from "../attention";

export function AttentionPage({ data, tripId }: { data: AttentionData; tripId: string }) {
  const upcoming = data.deadlines.filter((l) => !l.passed && !l.done);
  const soon = upcoming.filter((l) => l.warning);
  const later = upcoming.filter((l) => !l.warning);
  const closed = data.deadlines.filter((l) => l.passed || l.done);
  return (
    <>
      <InboxNotice data={data} tripId={tripId} />
      <DeadlineSection tripId={tripId} canEdit={data.canEdit} title="Decide soon" lines={soon} />
      <DeadlineSection tripId={tripId} canEdit={data.canEdit} title={soon.length ? "Later" : "Deadlines"} lines={later} />
      <CheckList tripId={tripId} canEdit={data.canEdit} checks={data.findings.map(toListed)} anchored title="Worth a look" />
      {closed.length > 0 && (
        <details className={styles.section}>
          <summary className={`${styles.muted} ${styles.summaryRow}`}>Done or passed</summary>
          <ul className={styles.list}>
            {closed.map((l) => (
              <li key={l.id}>
                <div className={styles.muted}>{l.sentence}</div>
                {l.done && !l.passed && (
                  <>
                    <div className={styles.muted}>Marked as {deadlineDoneLabel(l.kind).toLowerCase()}.</div>
                    {data.canEdit && <DeadlineShowAgain tripId={tripId} deadlineId={l.id} sentence={l.sentence} />}
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {data.dismissed.length > 0 && (
        <details className={styles.section}>
          <summary className={`${styles.muted} ${styles.summaryRow}`}>Marked as fine ({data.dismissed.length})</summary>
          <ul className={styles.list}>
            {data.dismissed.map((d) => (
              <li key={d.anchor}>
                <div className={styles.muted}>{d.sentence}</div>
                <div className={styles.muted}>{d.by ? `${d.by}, ${d.on}` : `Marked ${d.on}`}</div>
                {data.canEdit && <ShowAgain tripId={tripId} anchor={d.anchor} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
