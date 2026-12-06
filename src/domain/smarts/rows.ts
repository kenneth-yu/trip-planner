import { toClientActions, type CheckActions, type ClientActions } from "../checks/actions";
import type { TipKind } from "./kinds";

export type RowName = "flight" | "check_in" | "check_out" | "event";

export interface RowSource {
  source: "check" | "tip";
  anchor: string;
  itemId: string;
  row: RowName;
  line: string;
  why: string;
  actions?: ClientActions;
  tipKind?: TipKind;
}

export interface RowLine {
  main: RowSource;
  also: string[];
}

export function rowKey(itemId: string, row: RowName): string {
  return `${itemId}:${row}`;
}

export function arrangeRows(sources: RowSource[]): Map<string, RowLine> {
  const ordered = [...sources.filter((s) => s.source === "check"), ...sources.filter((s) => s.source === "tip")];
  const rows = new Map<string, RowLine>();
  for (const source of ordered) {
    const key = rowKey(source.itemId, source.row);
    const existing = rows.get(key);
    if (existing) existing.also.push(source.line);
    else rows.set(key, { main: source, also: [] });
  }
  return rows;
}

interface FindingLike {
  anchor: string;
  kind: string;
  sentence: string;
  itemIds: string[];
  why?: string;
  actions: CheckActions;
}

export function checkSources(findings: FindingLike[]): RowSource[] {
  const out: RowSource[] = [];
  for (const f of findings) {
    const base = { source: "check" as const, anchor: f.anchor, line: f.sentence, why: f.why ?? "", actions: toClientActions(f.actions) };
    if (f.kind === "wrong_time" && f.itemIds[0]) out.push({ ...base, itemId: f.itemIds[0], row: "event" });
    if (f.kind === "risky_connection") {
      const second = f.itemIds[f.itemIds.length - 1];
      if (second) out.push({ ...base, itemId: second, row: "flight" });
    }
  }
  return out;
}

interface TipLike {
  anchor: string;
  kind: TipKind;
  itemId: string;
  row: "flight" | "check_in" | "check_out";
  line: string;
  why: string;
}

/** An open no-base check already names when to be at (or leave for) the airport, so that flight's airport tip is left out on the same screen. */
export function withoutRepeatedTips<T extends Pick<TipLike, "kind" | "itemId">>(tips: T[], shownChecks: Pick<FindingLike, "kind" | "itemIds">[]): T[] {
  const named = new Set(shownChecks.filter((f) => f.kind === "no_base_gap").map((f) => f.itemIds[f.itemIds.length - 1]));
  return tips.filter((t) => !(t.kind === "airport" && named.has(t.itemId)));
}

export function tipSources(tips: TipLike[]): RowSource[] {
  return tips.map((t) => ({ source: "tip" as const, anchor: t.anchor, itemId: t.itemId, row: t.row, line: t.line, why: t.why, tipKind: t.kind }));
}
