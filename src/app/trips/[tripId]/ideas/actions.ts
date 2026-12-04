"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { InputProblem } from "@/domain/import/problem";
import { formatClock, formatDayHeader, localDateKey, toLocal } from "@/domain/time/format";
import { AccessDenied } from "@/domain/visibility/project";
import { RATE_RULES, consumeRateLimit } from "@/server/security/rate-limit";
import { createIdea, dropIdea, editIdea, markIdeaDone, markIdeaNotDone, restoreIdea, scheduleIdea } from "@/server/services/idea-service";
import { NotFound } from "@/server/services/trip-service";
import { loadTripPage } from "@/server/web";

export interface IdeaState {
  status: string | null;
  error: string | null;
  undo: { intent: "restore" | "notdone"; ideaId: string } | null;
  day: string | null;
}

const TOO_MANY = "Too many changes just now. Wait a minute and try again.";
const NOTHING: IdeaState = { status: null, error: null, undo: null, day: null };
const SCHEDULE_DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const SCHEDULE_TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const STALE_IDEA = "That changed since. Nothing was done.";
const NEEDS_DAY = "Pick a day and a start time.";
const Ids = z.object({ tripId: z.string().uuid(), ideaId: z.string().min(1).max(64).optional() });
const Intent = z.enum(["add", "edit", "done", "notdone", "drop", "restore", "schedule"]);
const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
};
const typed = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : undefined;
};

export async function ideaAction(_previous: IdeaState, form: FormData): Promise<IdeaState> {
  const { tripId, ideaId } = Ids.parse({ tripId: form.get("tripId"), ideaId: form.get("ideaId") ?? undefined });
  const intent = Intent.parse(form.get("intent"));
  const { ctx, requester } = await loadTripPage(tripId, `/trips/${tripId}/ideas`);
  if (!(await consumeRateLimit(ctx.db, RATE_RULES.ideaChange, requester.userId, ctx.now())).allowed) return { ...NOTHING, error: TOO_MANY };
  const visibility = z.enum(["everyone", "only_me", "specific"]).optional().parse(text(form, "visibility"));
  const sharing = visibility ? { visibility, visibleToUserIds: visibility === "specific" ? form.getAll("visibleTo").filter((v): v is string => typeof v === "string") : [] } : {};
  const fields = { title: text(form, "title") ?? "", where: typed(form, "where"), note: typed(form, "note"), date: typed(form, "date"), time: typed(form, "time"), ...sharing };
  try {
    const id = ideaId ?? "";
    let state: IdeaState = NOTHING;
    if (intent === "add") {
      const idea = await createIdea(ctx, tripId, requester, fields);
      state = { ...NOTHING, status: idea.city ? `Added to ideas for ${idea.city}.` : "Added to ideas." };
    } else if (intent === "edit") {
      await editIdea(ctx, tripId, id, requester, fields);
      state = { ...NOTHING, status: "Saved." };
    } else if (intent === "done") {
      const idea = await markIdeaDone(ctx, tripId, id, requester);
      state = { status: `Marked ${idea.title} as done.`, error: null, undo: { intent: "notdone", ideaId: id }, day: null };
    } else if (intent === "notdone") {
      const idea = await markIdeaNotDone(ctx, tripId, id, requester);
      state = { ...NOTHING, status: `${idea.title} is back on the list.` };
    } else if (intent === "drop") {
      const idea = await dropIdea(ctx, tripId, id, requester);
      state = { status: `Deleted ${idea.title}.`, error: null, undo: { intent: "restore", ideaId: id }, day: null };
    } else if (intent === "restore") {
      const idea = await restoreIdea(ctx, tripId, id, requester);
      state = { ...NOTHING, status: idea.state === "done" ? `${idea.title} is back in Done.` : `${idea.title} is back on the list.` };
    } else {
      const date = SCHEDULE_DATE.safeParse(text(form, "date"));
      const start = SCHEDULE_TIME.safeParse(text(form, "startTime"));
      const endText = text(form, "endTime");
      const end = endText === undefined ? null : SCHEDULE_TIME.safeParse(endText);
      if (!date.success || !start.success || (end !== null && !end.success)) throw new InputProblem(NEEDS_DAY);
      const item = await scheduleIdea(ctx, tripId, id, requester, {
        type: "plan",
        title: fields.title,
        city: text(form, "city"),
        place: text(form, "place"),
        startLocal: `${date.data}T${start.data}`,
        endLocal: end === null ? undefined : `${date.data}T${end.data}`,
        notes: fields.note,
      });
      const local = toLocal(item.start);
      state = { ...NOTHING, status: `Added ${item.title} to ${formatDayHeader(local)}, ${formatClock(local)}.`, day: localDateKey(item.start) };
    }
    revalidatePath(`/trips/${tripId}/ideas`);
    revalidatePath(`/trips/${tripId}`, "layout");
    return state;
  } catch (e) {
    if (e instanceof NotFound && intent === "schedule") return { ...NOTHING, error: STALE_IDEA };
    if (e instanceof InputProblem || e instanceof AccessDenied || e instanceof NotFound) return { ...NOTHING, error: e.message };
    throw e;
  }
}
