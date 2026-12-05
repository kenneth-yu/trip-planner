import { inArray } from "drizzle-orm";
import type { Metadata } from "next";
import pageStyles from "../../../ui/page.module.css";
import { groupIdeas, ideaCity, localTime, type Idea } from "@/domain/ideas/ideas";
import { DateTime } from "@/domain/time/luxon";
import { buildDays } from "@/domain/time/days";
import { firstName } from "@/domain/people/first-name";
import { formatDayHeader, formatShortDate, toLocal } from "@/domain/time/format";
import * as t from "@/server/db/schema";
import { listIdeas } from "@/server/services/idea-service";
import { listTripMembers } from "@/server/services/member-service";
import { ideaPlaceOptions } from "@/server/services/place-options";
import { loadTripPage } from "@/server/web";
import { ideaGroupAnchor } from "./anchor";
import { dayChoicesFor } from "./day-choices";
import { IdeasBoard, type DoneRow, type IdeaGroupData, type IdeaRow } from "./ideas-board";
import { ShownAt } from "@/app/ui/connection/shown-at";

export const metadata: Metadata = { title: "Ideas", robots: { index: false, follow: false } };

function secondLine(idea: Idea): string | null {
  const place = idea.location?.name ?? null;
  const note = idea.note.split("\n")[0] ?? "";
  const when = idea.onDate ? [formatDayHeader(DateTime.fromISO(idea.onDate)), localTime(idea)].filter(Boolean).join(", ") : null;
  return [when, place, note].filter((part) => part && part.length > 0).join(" · ") || null;
}

export default async function IdeasPage({ params, searchParams }: PageProps<"/trips/[tripId]/ideas">) {
  const { tripId } = await params;
  const { add } = await searchParams;
  const { ctx, requester, view } = await loadTripPage(tripId);
  const all = await listIdeas(ctx, tripId, requester);
  const people = view.permissions.canEdit ? (await listTripMembers(ctx, tripId, requester)).filter((m) => m.userId !== view.viewerUserId).map((m) => ({ userId: m.userId, name: m.name })) : [];
  const days = buildDays(view);
  const open = all.filter((idea) => idea.state === "open");
  const finished = all.filter((idea) => idea.state === "done");
  const todayKey = DateTime.fromMillis(ctx.now().getTime(), { zone: view.homeZone }).toISODate();
  const choices = new Map<string, ReturnType<typeof dayChoicesFor>>();
  const choicesFor = (city: string | null) => {
    if (city === null || !view.permissions.canEdit) return [];
    const known = choices.get(city) ?? dayChoicesFor(view, days, city, todayKey);
    choices.set(city, known);
    return known;
  };
  const row = (idea: Idea): IdeaRow => {
    const city = ideaCity(idea);
    return {
      id: idea.id,
      title: idea.title,
      second: secondLine(idea),
      note: idea.note,
      where: idea.location?.name ?? city ?? "",
      onDate: idea.onDate,
      time: idea.startsAt && idea.whenZone ? DateTime.fromISO(idea.startsAt, { zone: "utc" }).setZone(idea.whenZone).toFormat("HH:mm") : null,
      zoneName: city && idea.whenZone ? city : null,
      visibility: idea.visibility,
      visibleTo: idea.visibleToUserIds,
      mine: idea.createdBy === view.viewerUserId,
      days: choicesFor(city),
    };
  };
  const groups: IdeaGroupData[] = groupIdeas(view, days, open).map((group) => ({ title: group.title, anchor: ideaGroupAnchor(group.city), ideas: group.ideas.map(row) }));
  const doers = finished.flatMap((idea) => (idea.doneBy ? [idea.doneBy] : []));
  const names = new Map((doers.length > 0 ? await ctx.db.select({ id: t.users.id, name: t.users.name }).from(t.users).where(inArray(t.users.id, doers)) : []).map((u) => [u.id, u.name]));
  const done: DoneRow[] = finished.map((idea) => {
    const when = idea.doneAt ? formatShortDate(toLocal({ at: idea.doneAt, zone: view.homeZone })) : null;
    const who = idea.doneBy ? names.get(idea.doneBy) : null;
    return { id: idea.id, title: idea.title, doneText: `Done${when ? ` ${when}` : ""}${who ? `, ${firstName(who)}` : ""}` };
  });
  return (
    <>
      <ShownAt />
      <div className={pageStyles.narrow}>
        <h2 className={pageStyles.sectionTitle}>Ideas</h2>
        <IdeasBoard tripId={tripId} groups={groups} done={done} canEdit={view.permissions.canEdit} people={people} places={view.permissions.canEdit ? ideaPlaceOptions(view, days) : []} startAdding={add === "1"} />
      </div>
    </>
  );
}
