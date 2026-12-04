import type { ListedDeadline } from "../deadlines/deadlines";

export interface AttentionCounts {
  decideSoon: number;
  later: number;
  worthALook: number;
  fresh: number;
  freshIsUrgent: boolean;
}

export interface AttentionInput {
  deadlines: readonly ListedDeadline[];
  checks: readonly { anchor: string }[];
  seen: ReadonlySet<string>;
}

export function openDeadlines(deadlines: readonly ListedDeadline[]): ListedDeadline[] {
  return deadlines.filter((d) => !d.passed && !d.done);
}

export function unseenKeys({ deadlines, checks, seen }: AttentionInput): string[] {
  return [...openDeadlines(deadlines).map((d) => d.id), ...checks.map((c) => c.anchor)].filter((key) => !seen.has(key));
}

export function attentionCounts(input: AttentionInput): AttentionCounts {
  const open = openDeadlines(input.deadlines);
  const fresh = new Set(unseenKeys(input));
  return {
    decideSoon: open.filter((d) => d.warning).length,
    later: open.filter((d) => !d.warning).length,
    worthALook: input.checks.length,
    fresh: fresh.size,
    freshIsUrgent: open.some((d) => d.warning && fresh.has(d.id)),
  };
}

const COUNT_CAP = 99;

export function freshDisplay(count: number): string {
  return count > COUNT_CAP ? `${COUNT_CAP}+` : String(count);
}

export function freshLabel(count: number): string {
  return `Deadlines, ${freshDisplay(count)} new`;
}
