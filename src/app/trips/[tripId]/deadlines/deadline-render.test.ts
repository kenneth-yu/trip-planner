import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Attention } from "@/server/attention";
import type { ListedDeadline } from "@/domain/deadlines/deadlines";
import { AttentionPage } from "./attention-page";
import { keepHeldDeadlines } from "../deadline-list";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("./actions", () => ({
  dismissCheckAction: vi.fn(),
  restoreCheckAction: vi.fn(),
  markDeadlineDoneAction: vi.fn(),
  restoreDeadlineAction: vi.fn(),
  markAttentionSeenAction: vi.fn(),
}));
vi.mock("../smart-actions", () => ({ applyFixAction: vi.fn(), undoFixAction: vi.fn(), hideTipKindAction: vi.fn() }));

const TRIP = "00000000-0000-4000-8300-000000000001";

function line(id: string, patch: Partial<ListedDeadline>): ListedDeadline {
  return { id, itemId: "item", kind: "free_cancellation", at: "2026-11-28T14:59:00.000Z", sentence: `Hotel ${id} becomes non refundable in 2 days`, exact: "Sat Nov 28, 11:59pm Tokyo", warning: false, passed: false, needsConfirming: false, done: false, ...patch };
}

function finding(anchor: string) {
  return {
    key: `k${anchor}`,
    kind: "overlapping_stays" as const,
    sentence: `Two stays overlap, check ${anchor}.`,
    itemIds: ["a", "b"],
    anchor,
    actions: { fixes: [], dismissLabel: "Both are right" },
  };
}

function data(deadlines: ListedDeadline[], findings: number, canEdit: boolean): Attention {
  const all = Array.from({ length: findings }, (_, i) => finding(`${i}`.padStart(16, "0")));
  return { deadlines, findings: all, dismissed: [], everyFinding: all, canEdit, pending: 0, pendingFrom: [], beforeTrip: false, tripStartMs: null };
}

const html = (deadlines: ListedDeadline[], findings: number, canEdit = true) => renderToStaticMarkup(createElement(AttentionPage, { data: data(deadlines, findings, canEdit), tripId: TRIP, flags: [] }));

const headings = (markup: string) => [...markup.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));

describe("section counts on the Deadlines page", () => {
  const lines = [line("a", { warning: true }), line("b", { warning: true }), line("c", {}), line("d", { passed: true }), line("e", { done: true, warning: true })];

  it("puts each section's open count after its heading, counting neither passed nor done ones", () => {
    expect(headings(html(lines, 3))).toEqual(["Decide soon 2", "Later 1", "Worth a look 3"]);
  });

  it("leaves a section with nothing open out, count and all", () => {
    expect(headings(html([line("d", { passed: true })], 0))).toEqual([]);
    expect(headings(html([line("c", {})], 0))).toEqual(["Deadlines 1"]);
  });

  it("folds done and passed ones into Done or passed, with Undo only for done ones that editors may undo", () => {
    const markup = html(lines, 0);
    expect(markup).toContain("Done or passed");
    expect(markup).not.toContain("Already passed");
    expect(markup).toContain("Hotel e becomes non refundable in 2 days");
    expect(markup.match(/aria-label="Undo: /g)).toHaveLength(1);
    expect(html(lines, 0, false)).not.toContain("Undo");
  });

  it("gives editors a Done button named for the deadline, and Decided is the word for a decision", () => {
    const markup = html([line("a", { warning: true }), line("b", { kind: "other" })], 0);
    expect(markup).toContain('aria-label="Decided: Hotel a becomes non refundable in 2 days"');
    expect(markup).toContain('aria-label="Done: Hotel b becomes non refundable in 2 days"');
  });

  it("gives viewers the sentences and counts but no buttons", () => {
    const markup = html(lines, 2, false);
    expect(headings(markup)).toEqual(["Decide soon 2", "Later 1", "Worth a look 2"]);
    expect(markup).not.toContain("<button");
  });
});

describe("keeping a deadline just marked done in place until it is undone", () => {
  it("keeps held ones where they were and drops the rest", () => {
    const shown = [line("a", {}), line("b", {}), line("c", {})];
    expect(keepHeldDeadlines(shown, [line("a", {}), line("c", {})], new Set(["b"])).map((l) => l.id)).toEqual(["a", "b", "c"]);
    expect(keepHeldDeadlines(shown, [line("a", {})], new Set()).map((l) => l.id)).toEqual(["a"]);
  });
});
