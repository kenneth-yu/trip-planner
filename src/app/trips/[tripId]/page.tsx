import Link from "@/app/ui/link";
import { DateTime } from "@/domain/time/luxon";
import styles from "../../ui/page.module.css";
import { loadTripPage } from "@/server/web";
import { checksForTripPage, gridChecks, loadAttention, withoutHiddenBubbles } from "@/server/attention";
import { buildDays } from "@/domain/time/days";
import { dayStrip, drawnOnOverview, phoneChecks, phoneOverview, pickDay, upNext } from "@/domain/timeline/trip-grid";
import { tripGrid } from "@/server/trip-grid";
import { DayView } from "./day-view";
import { AttentionPanel } from "./attention";
import { TripGridView } from "./trip-grid";
import { DayStrip } from "./day-strip";
import { DAY_PANEL_ID } from "./day-panel";
import { UpNext } from "./up-next";
import { PhoneOverviewList } from "./phone-overview";
import { WhereSleep } from "./where-sleep";
import { loadSleepPlan } from "@/server/services/flag-service";
import { flagAnchor } from "@/server/services/flag-store";
import { arrangeRows, checkSources, tipSources, withoutRepeatedTips } from "@/domain/smarts/rows";
import { acknowledgeTipsIntro, loadTipsForPage } from "@/server/services/smarts-service";
import { listIdeas } from "@/server/services/idea-service";
import { ShownAt } from "@/app/ui/connection/shown-at";
import { personalOf } from "@/server/personal";
import { otherLines, sharingStatus, stayingRow, statusTitle, withNames } from "@/domain/people/personal";
import { listTripMembers } from "@/server/services/member-service";
import markStyles from "@/app/ui/item-form/marks.module.css";

export default async function TripPage({ params, searchParams }: PageProps<"/trips/[tripId]">) {
  const { tripId } = await params;
  const { day, added } = await searchParams;
  const requested = typeof day === "string" ? day : null;
  const { view, ctx, requester } = await loadTripPage(tripId);
  const personal = personalOf(view);
  const mine = personal.mine;
  const shown = personal.travelerId === null ? withNames(view) : mine;
  const lines = otherLines(personal);
  const addedItem = typeof added === "string" ? view.items.find((i) => i.id === added) : undefined;
  const memberNames = addedItem?.visibility === "specific" && requester.kind === "member" ? new Map((await listTripMembers(ctx, tripId, requester)).map((m) => [m.userId, m.name])) : new Map<string, string>();
  const addedStatus = addedItem ? sharingStatus(`Added ${statusTitle(addedItem)}.`, addedItem, view, memberNames) : null;
  const nowMs = ctx.now().getTime();
  const todayKey = DateTime.fromMillis(nowMs, { zone: view.homeZone }).toISODate();
  const attention = await loadAttention(ctx, view, requester);
  const shownTips = await loadTipsForPage(ctx, mine, requester);
  if (shownTips.showIntro && requester.kind === "member") await acknowledgeTipsIntro(ctx, requester);
  const tripChecks = checksForTripPage(attention.findings, mine, attention.tripStartMs, nowMs);
  const smart = { rows: arrangeRows([...checkSources(attention.findings), ...tipSources(withoutRepeatedTips(shownTips.tips, tripChecks))]), showIntro: shownTips.showIntro };
  const plan = await loadSleepPlan(ctx, view, requester);
  const anchorOf = (key: string) => flagAnchor(tripId, key);
  const days = buildDays(shown, { others: { lines, staying: stayingRow(personal) } });
  const fullGrid = tripGrid(shown, nowMs, plan, lines, days.map((d) => d.key));
  const ideas = (await listIdeas(ctx, tripId, requester)).filter((idea) => idea.state === "open");
  const everyDay = requested === "all";
  const onGrid = gridChecks(mine, fullGrid, attention.everyFinding, attention.findings);
  const grid = fullGrid && withoutHiddenBubbles(fullGrid, onGrid.hidden);
  const selected = grid ? pickDay(grid.days, requested) : null;
  const panelChecks = tripChecks.filter((f) => !onGrid.drawn.has(f.anchor));
  const overview = grid ? phoneOverview(grid, phoneChecks(mine, tripChecks), todayKey, onGrid.links) : null;
  const onOverview = overview ? drawnOnOverview(overview) : new Set<string>();
  const alertChecks = tripChecks.filter((f) => !onOverview.has(f.anchor));
  const canEdit = view.permissions.canEdit;
  const hasAttention = plan.summary !== null || attention.pending > 0 || attention.deadlines.some((d) => !d.passed && !d.done && d.warning) || panelChecks.length > 0 || ideas.length > 0 || canEdit;
  return (
    <>
      <ShownAt />
      {addedStatus && (
        <p role="status" className={markStyles.flash}>
          {addedStatus}
        </p>
      )}
      {grid && (
        <section className={`${styles.wideOnly} ${styles.gridWrap}`}>
          <TripGridView grid={grid} selectedKey={everyDay ? null : selected} dayHref={(key) => `?day=${key}`} itemHref={(itemId) => `/trips/${tripId}/items/${itemId}`} checkHref={(key) => (onGrid.links[key] ? `/trips/${tripId}/deadlines#check-${onGrid.links[key]}` : null)} />
        </section>
      )}
      <div className={styles.wideOnly}>
        <div className={hasAttention ? styles.columns : undefined}>
        {hasAttention && (
          <aside>
            <WhereSleep plan={plan} tripId={tripId} canEdit={canEdit} folded={false} anchorOf={anchorOf} />
            <AttentionPanel data={attention} tripId={tripId} checks={panelChecks} ideasOpen={ideas.length} />
          </aside>
        )}
        <div>
          <DayView view={shown} days={days} todayKey={todayKey} only={everyDay || !selected ? undefined : selected} anchors={false} smart={smart} ideas={ideas} />
          {days.length > 1 && (
            <p className={styles.muted}>
              <Link href={everyDay ? "?" : "?day=all"}>{everyDay ? "Show one day at a time" : "Show every day"}</Link>
            </p>
          )}
        </div>
        </div>
      </div>
      <div className={styles.phoneOnly}>
        <WhereSleep plan={plan} tripId={tripId} canEdit={canEdit} folded anchorOf={anchorOf} />
        <UpNext entries={upNext(shown, nowMs)} attention={attention} checks={alertChecks} tripId={tripId} />
        {overview && <PhoneOverviewList overview={overview} selectedKey={everyDay ? null : selected} />}
        {grid && <DayStrip days={dayStrip(grid)} selectedKey={everyDay ? null : selected} />}
        <div id={DAY_PANEL_ID}>
          <DayView view={shown} days={days} todayKey={todayKey} only={everyDay || !selected ? undefined : selected} anchors={false} smart={smart} ideas={ideas} />
        </div>
        {days.length > 1 && (
          <p className={styles.muted}>
            <Link href={everyDay ? "?" : "?day=all"}>{everyDay ? "Show one day at a time" : "Show every day"}</Link>
          </p>
        )}
      </div>
    </>
  );
}
