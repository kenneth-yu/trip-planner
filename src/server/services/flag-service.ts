import { and, eq } from "drizzle-orm";
import * as t from "../db/schema";
import type { ServiceContext } from "./context";
import { FlagAnchor, flagAnchor, hiddenFlags } from "./flag-store";
import { tipsForPerson } from "./smarts-service";
import { personalOf } from "../personal";
import { DateTime } from "@/domain/time/luxon";
import { sleepFlags, sleepPlan, type SleepPlan } from "@/domain/timeline/sleep-plan";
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

function planFrom(view: TripView, nowMs: number): { from?: string } {
  const firstStart = view.items.map((i) => i.start.at).sort()[0];
  const beforeTrip = !firstStart || new Date(nowMs).toISOString() < firstStart;
  return beforeTrip ? {} : { from: DateTime.fromMillis(nowMs, { zone: view.homeZone }).toISODate() };
}

export async function loadSleepPlan(ctx: ServiceContext, view: TripView, requester: Requester): Promise<SleepPlan> {
  const hidden = await hiddenFlags(ctx, view.trip.id, requester);
  return sleepPlan(personalOf(view).mine, { ...planFrom(view, ctx.now().getTime()), hidden: (flag) => hidden.has(flagAnchor(view.trip.id, flag.key)) });
}

async function personalFlags(ctx: ServiceContext, view: TripView, requester: Requester): Promise<PersonalFlag[]> {
  const tripId = view.trip.id;
  const out = new Map<string, PersonalFlag>();
  for (const perspective of perspectives(view)) {
    for (const tip of (await tipsForPerson(ctx, perspective, requester)).tips) out.set(tip.anchor, { anchor: tip.anchor, line: tip.line, hidden: TIP_DISMISS[tip.kind].hidden });
  }
  for (const flag of sleepFlags(personalOf(view).mine, planFrom(view, ctx.now().getTime()))) {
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
