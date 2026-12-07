import styles from "./trip-grid.module.css";
import { halfDays, type HalfDays, type TripGrid } from "@/domain/timeline/trip-grid";

const CITY = [styles.city1, styles.city2, styles.city3, styles.city4, styles.city5];
const PER_CELL = 3;

export function TripGridView({ grid, dayHref, itemHref, selectedKey, checkHref }: { grid: TripGrid; dayHref: (dayKey: string) => string; itemHref: ((itemId: string) => string) | null; selectedKey: string | null; checkHref: (key: string) => string | null }) {
  const col = (i: number) => `${2 * i + 2} / span 2`;
  const days = (from: number, to: number) => `${2 * from + 2} / ${2 * to + 2}`;
  const halves = (h: HalfDays) => `${h.start + 2} / ${h.end + 2}`;
  const hasUnsure = grid.unsure.length > 0;
  const hasTravel = grid.travel.some((cell) => cell.length > 0);
  const hasPlans = grid.plans.some((cell) => cell.length > 0);
  const order = ["sleep", ...(hasTravel ? ["travel"] : []), ...(hasPlans ? ["plans"] : []), ...(hasUnsure ? ["unsure"] : [])];
  const rowOf = (name: string) => order.indexOf(name) + 2;
  const rows = { head: 1, sleep: rowOf("sleep"), travel: rowOf("travel"), plans: rowOf("plans"), unsure: rowOf("unsure") };
  return (
    <div className={styles.scroll}>
      <div
        className={styles.grid}
        style={{
          gridTemplateColumns: `6.5rem repeat(${grid.days.length * 2}, minmax(3.625rem, 6rem))`,
          gridTemplateRows: `repeat(${order.length + 1}, auto)`,
          minWidth: `calc(6.5rem + ${grid.days.length} * 7.25rem)`,
        }}
      >
        <span className={`${styles.band} ${styles.bandSleep}`} style={{ gridRow: rows.sleep }} />
        {hasTravel && <span className={`${styles.band} ${styles.bandTravel}`} style={{ gridRow: rows.travel }} />}
        {hasPlans && <span className={`${styles.band} ${styles.bandPlans}`} style={{ gridRow: rows.plans }} />}
        {hasUnsure && <span className={`${styles.band} ${styles.bandUnsure}`} style={{ gridRow: rows.unsure }} />}
        {grid.days.map((d, i) => (
          <span key={`col-${d.key}`} className={`${styles.column} ${d.key === selectedKey ? styles.selected : ""} ${d.today ? styles.today : ""}`} style={{ gridColumn: col(i) }} />
        ))}

        <span className={styles.corner} style={{ gridRow: rows.head }} />
        {grid.days.map((d, i) => (
          <a key={`head-${d.key}`} href={dayHref(d.key)} className={`${styles.head} ${d.key === selectedKey ? styles.headSelected : ""}`} aria-current={d.key === selectedKey ? "date" : undefined} style={{ gridColumn: col(i), gridRow: rows.head }}>
            {d.month && <span className={styles.month}>{d.month} </span>}
            {d.weekday}
            <b>{d.day}</b>
          </a>
        ))}

        <span className={`${styles.rowLabel} ${styles.bandSleep}`} style={{ gridRow: rows.sleep }}>Sleeping in</span>
        {grid.sleep.map((s) => (
          <div key={s.key} className={styles.sleep} style={{ gridColumn: halves(s), gridRow: rows.sleep }}>
            <a className={`${styles.block} ${grid.sleep.some((o) => o.end === s.start) ? styles.joinStart : ""} ${grid.sleep.some((o) => o.start === s.end) ? styles.joinEnd : ""} ${s.cityIndex === null ? styles.noCity : CITY[s.cityIndex % CITY.length]} ${s.draft || s.unsure ? styles.draft : ""}`} href={s.stayId && itemHref ? itemHref(s.stayId) : dayHref(grid.days[s.from].key)} title={s.draft ? `${s.label}. Not booked yet` : s.label}>
              <b>{s.where}</b>
              <span className={styles.srOnly}>{`, ${s.dates}, `}</span>
              <span>
                {s.nights} night{s.nights === 1 ? "" : "s"}
                {s.city && `, ${s.stays.join(" and ")}`}
                {s.unsure && ", not sure yet"}
              </span>
            </a>
          </div>
        ))}

        {grid.nights.map((mark, i) =>
          mark === null ? null : (
            <div key={`night-${grid.days[i].key}`} className={styles.sleep} style={{ gridColumn: halves(halfDays(i, i + 1, grid.days.length)), gridRow: rows.sleep }}>
              <a className={mark === "bed" ? styles.needBed : styles.onPlane} href={dayHref(grid.days[i].key)}>
                {mark === "bed" ? "Need a bed" : "On the plane"}
              </a>
            </div>
          ),
        )}

        {hasTravel && <span className={`${styles.rowLabel} ${styles.bandTravel}`} style={{ gridRow: rows.travel }}>Travel</span>}
        {hasTravel && grid.travel.map((entries, i) => (
          <div key={`travel-${grid.days[i].key}`} className={styles.cell} style={{ gridColumn: col(i), gridRow: rows.travel }}>
            {entries.map((t) =>
              t.kind === "other" ? (
                <a key={t.key} href={t.href} className={`${styles.entry} ${styles.other}`}>
                  <b>{t.names}</b> {t.title}
                </a>
              ) : (
                <a key={t.key} href={checkHref(t.key) ?? dayHref(grid.days[i].key)} className={`${styles.entry} ${t.kind === "missing" ? styles.missing : ""} ${t.draft || t.unsure ? styles.draft : ""}`} title={t.draft || t.unsure ? `${t.title}${t.unsure ? ", not sure yet" : ""}${t.draft ? ". Not booked yet" : ""}` : undefined}>
                  {t.title}
                  {t.time && <small>{t.time}</small>}
                </a>
              ),
            )}
          </div>
        ))}

        {hasPlans && <span className={`${styles.rowLabel} ${styles.bandPlans}`} style={{ gridRow: rows.plans }}>Plans</span>}
        {hasPlans && grid.plans.map((entries, i) => (
          <div key={`plans-${grid.days[i].key}`} className={styles.cell} style={{ gridColumn: col(i), gridRow: rows.plans }}>
            {entries.slice(0, PER_CELL).map((p) => (
              <a key={p.key} href={dayHref(grid.days[i].key)} className={`${styles.entry} ${p.draft ? styles.draft : ""}`} title={p.draft ? `${p.title}. Not booked yet` : undefined}>
                {p.title}
                <small>{p.time}</small>
              </a>
            ))}
            {entries.length > PER_CELL && (
              <a href={dayHref(grid.days[i].key)} className={styles.more}>
                +{entries.length - PER_CELL} more
              </a>
            )}
          </div>
        ))}

        {hasUnsure && <span className={`${styles.rowLabel} ${styles.bandUnsure}`} style={{ gridRow: rows.unsure }}>Not sure yet</span>}
        {grid.unsure.map((u) => (
          <div key={u.key} className={styles.unsure} style={{ gridColumn: days(u.from, u.to), gridRow: rows.unsure }}>
            <a className={styles.unsureBlock} href={checkHref(u.key) ?? dayHref(grid.days[u.from].key)}>
              Is this a second booking? {u.title}
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}
