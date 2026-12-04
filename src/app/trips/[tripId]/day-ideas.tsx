import Link from "next/link";
import styles from "./days.module.css";
import { ideaGroupAnchor } from "./ideas/anchor";

export interface DayIdeaLine {
  city: string;
  line: string;
}

export function DayIdeas({ lines, tripId }: { lines: DayIdeaLine[]; tripId: string }) {
  if (lines.length === 0) return null;
  return (
    <>
      {lines.map((item) => (
        <div key={item.city} className={styles.ideas}>
          <Link className={styles.ideasLink} href={`/trips/${tripId}/ideas#${ideaGroupAnchor(item.city)}`}>
            {item.line}
          </Link>
        </div>
      ))}
    </>
  );
}
