import { ideaCity, type Idea } from "@/domain/ideas/ideas";
import { buildDays, type DayEntry } from "@/domain/time/days";
import type { ListedDeadline } from "@/domain/deadlines/deadlines";
import { deadlineDoneLabel } from "@/domain/deadlines/done-label";
import type { Finding } from "@/domain/checks/checks";
import type { TripView } from "@/domain/visibility/project";
import type { InboxEntry } from "../services/inbox-service";
import { formatClock, formatShortDate, toLocal } from "@/domain/time/format";

function entryLine(e: DayEntry): string {
  switch (e.kind) {
    case "flight": {
      const c = e.card;
      const tag = c.arrive.tag ? ` (${c.arrive.tag})` : "";
      return `${c.depart.time} ${c.header}: ${c.depart.place} to ${c.arrive.place}, lands ${c.arrive.time}${tag}, ${c.duration} [item ${e.itemId}]`;
    }
    case "arrival":
      return `${e.time} ${e.text}`;
    case "in_air":
      return e.text;
    case "check_in":
    case "check_out":
      return `${e.time} ${e.text}${e.place ? `, ${e.place}` : ""} [item ${e.itemId}]`;
    case "event":
      return `${e.time} ${e.title}${e.place ? `, ${e.place}` : ""} [item ${e.itemId}]`;
    case "busy":
      return `${e.time} Busy`;
    case "other":
      return `${e.time} ${e.names} ${e.rest} [item ${e.itemId}]`;
    case "staying":
      return `${e.title} [item ${e.itemId}]`;
  }
}

export function describeIdeas(ideas: Idea[]): string {
  if (ideas.length === 0) return "";
  const lines = ideas.map((idea) => {
    const where = [ideaCity(idea), idea.location?.name].filter(Boolean).join(", ");
    return `- ${idea.title}${where ? ` (${where})` : ""}${idea.state === "done" ? " [done]" : ""}${idea.note ? `: ${idea.note}` : ""}`;
  });
  return `\n\nIdeas, things to do with no time yet. They are not on the schedule:\n${lines.join("\n")}`;
}

export function describeTrip(view: TripView, deadlines: ListedDeadline[], findings: Finding[]): string {
  const lines = [`Trip: ${view.trip.name} (id ${view.trip.id})`, `Travelers: ${view.travelers.map((t) => t.name).join(", ")}`, "All times are local to where each thing happens.", ""];
  const drafts = new Set(view.items.filter((i) => !i.booked).map((i) => i.id));
  for (const day of buildDays(view)) {
    lines.push(`${day.header}${day.place ? ` · ${day.place}` : ""}`);
    if (day.isFree) lines.push("  Free day");
    for (const e of day.entries) lines.push(`  ${entryLine(e)}${"itemId" in e && drafts.has(e.itemId) ? " [booked: false]" : ""}`);
  }
  const open = deadlines.filter((d) => !d.done);
  const settled = deadlines.filter((d) => d.done);
  if (open.length) {
    lines.push("", "Deadlines:");
    for (const d of open) lines.push(`  ${d.sentence}. ${d.exact}${d.needsConfirming ? " (check the booking terms)" : ""}`);
  }
  if (settled.length) {
    lines.push("", "Deadlines already handled, nothing to do:");
    for (const d of settled) lines.push(`  ${d.sentence}. Marked as ${deadlineDoneLabel(d.kind).toLowerCase()}.`);
  }
  if (findings.length) {
    lines.push("", "Things to check:");
    for (const f of findings) lines.push(`  ${f.sentence}`);
  }
  return lines.join("\n");
}

export function describeInbox(entries: InboxEntry[]): string {
  if (!entries.length) return "The review inbox is empty.";
  return entries
    .map((e) => {
      const p = e.proposed;
      const when = `${formatShortDate(toLocal(p.start))} ${formatClock(toLocal(p.start))}`;
      const bits = [`${p.type} "${p.title}" ${when}`];
      if (e.match) bits.push(`${e.match.strength} match with "${e.match.title}"`);
      for (const d of e.differences) bits.push(`records disagree on ${d.field}: ${d.values.join(" vs ")}`);
      for (const problem of p.problems) bits.push(problem);
      return `- ${bits.join("; ")} (from ${e.label || e.source})`;
    })
    .join("\n");
}
