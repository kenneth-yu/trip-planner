import { and, eq } from "drizzle-orm";
import * as t from "../db/schema";
import type { ServiceContext } from "./context";
import { FlagAnchor, flagAnchor, hiddenFlags } from "./flag-store";
import { tipsForPerson } from "./smarts-service";
import { personalOf } from "../personal";
import { DateTime } from "@/domain/time/luxon";
import { dismissedCheckKeys } from "./check-service";
import { isBeforeTrip } from "@/domain/time/trip-start";
import { nowhereKey } from "@/domain/checks/checks";
import { sleepFlags, sleepPlan, type SettledNight, type SleepPlan } from "@/domain/timeline/sleep-plan";
import { SLEEP_DISMISS, TIP_DISMISS } from "@/domain/attention/dismiss";
import { perspectives } from "@/domain/people/personal";
import { AccessDenied, type TripView } from "@/domain/visibility/project";
import type { Requester } from "@/domain/types";

export class FlagGone extends Error {
  constructor() {
    super("That is not showing any more. Reload the page.");
    this.name = "FlagGone";
  }
}

export interface PersonalFlag {
  anchor: string;
  line: string;
  hidden: string;
}

export async function settledNights(ctx: ServiceContext, tripId: string, seen: Pick<TripView, "items">): Promise<SettledNight> {
  const dismissed = await dismissedCheckKeys(ctx, tripId);
  return (night) => dismissed.has(nowhereKey(seen, night));
}

export async function loadVisitorSleepPlan(ctx: ServiceContext, view: TripView): Promise<SleepPlan> {
  return sleepPlan(view, { settled: await settledNights(ctx, view.trip.id, view) });
}

async function planOptions(ctx: ServiceContext, view: TripView, mine: Pick<TripView, "items">): Promise<{ from?: string; settled: SettledNight }> {
  const now = ctx.now();
  const settled = await settledNights(ctx, view.trip.id, mine);
  return isBeforeTrip(view, now) ? { settled } : { from: DateTime.fromJSDate(now, { zone: view.homeZone }).toISODate(), settled };
}

export async function loadSleepPlan(ctx: ServiceContext, view: TripView, requester: Requester): Promise<SleepPlan> {
  const hidden = await hiddenFlags(ctx, view.trip.id, requester);
  const mine = personalOf(view).mine;
  return sleepPlan(mine, { ...(await planOptions(ctx, view, mine)), hidden: (flag) => hidden.has(flagAnchor(view.trip.id, flag.key)) });
}

async function personalFlags(ctx: ServiceContext, view: TripView, requester: Requester): Promise<PersonalFlag[]> {
  const tripId = view.trip.id;
  const out = new Map<string, PersonalFlag>();
  for (const perspective of perspectives(view)) {
    for (const tip of (await tipsForPerson(ctx, perspective, requester)).tips) out.set(tip.anchor, { anchor: tip.anchor, line: tip.line, hidden: TIP_DISMISS[tip.kind].hidden });
  }
  const mine = personalOf(view).mine;
  for (const flag of sleepFlags(mine, await planOptions(ctx, view, mine))) {
    const anchor = flagAnchor(tripId, flag.key);
    out.set(anchor, { anchor, line: flag.text, hidden: SLEEP_DISMISS[flag.kind].hidden });
  }
  return [...out.values()];
}

export async function listHiddenFlags(ctx: ServiceContext, view: TripView, requester: Requester): Promise<PersonalFlag[]> {
  const hidden = await hiddenFlags(ctx, view.trip.id, requester);
  if (hidden.size === 0) return [];
  return (await personalFlags(ctx, view, requester)).filter((f) => hidden.has(f.anchor));
}

export async function dismissFlag(ctx: ServiceContext, view: TripView, requester: Requester, anchor: string): Promise<void> {
  if (requester.kind !== "member") throw new AccessDenied();
  const parsed = FlagAnchor.safeParse(anchor);
  if (!parsed.success || !(await personalFlags(ctx, view, requester)).some((f) => f.anchor === parsed.data)) throw new FlagGone();
  await ctx.db.insert(t.flagDismissals).values({ tripId: view.trip.id, userId: requester.userId, flagAnchor: parsed.data, dismissedAt: ctx.now() }).onConflictDoNothing();
}

export async function restoreFlag(ctx: ServiceContext, view: TripView, requester: Requester, anchor: string): Promise<void> {
  if (requester.kind !== "member") throw new AccessDenied();
  const parsed = FlagAnchor.safeParse(anchor);
  if (!parsed.success) throw new FlagGone();
  await ctx.db
    .delete(t.flagDismissals)
    .where(and(eq(t.flagDismissals.tripId, view.trip.id), eq(t.flagDismissals.userId, requester.userId), eq(t.flagDismissals.flagAnchor, parsed.data)));
}
