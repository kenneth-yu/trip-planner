import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Attention } from "@/server/attention";
import type { ListedDeadline } from "@/domain/deadlines/deadlines";
import { AttentionPanel } from "./attention";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("./deadlines/actions", () => ({ dismissCheckAction: vi.fn(), restoreCheckAction: vi.fn() }));
vi.mock("./smart-actions", () => ({ applyFixAction: vi.fn(), undoFixAction: vi.fn(), hideTipKindAction: vi.fn() }));

const TRIP = "00000000-0000-4000-8300-000000000001";

function line(id: string, patch: Partial<ListedDeadline>): ListedDeadline {
  return { id, itemId: "item", kind: "free_cancellation", at: "2027-01-14T14:59:00.000Z", sentence: `Hotel ${id} becomes non refundable in 40 days`, exact: "Thu Jan 14, 11:59pm Tokyo", warning: false, passed: false, needsConfirming: false, done: false, ...patch };
}

function check(anchor: string) {
  return {
    key: `k${anchor}`,
    kind: "overlapping_stays" as const,
    sentence: `Two stays overlap, check ${anchor}.`,
    itemIds: ["a", "b"],
    anchor,
    actions: { fixes: [], dismissLabel: "Both are right" },
  };
}

function data(deadlines: ListedDeadline[], canEdit: boolean): Attention {
  return { deadlines, findings: [], dismissed: [], everyFinding: [], canEdit, pending: 0, pendingFrom: [], beforeTrip: true, tripStartMs: null };
}

const panel = (deadlines: ListedDeadline[], checks: ReturnType<typeof check>[], canEdit = true) => renderToStaticMarkup(createElement(AttentionPanel, { data: data(deadlines, canEdit), tripId: TRIP, checks }));

const panelSection = (markup: string) => markup.match(/<section[^>]*>([\s\S]*?)<\/section>/)?.[1];

describe("the trip page attention panel", () => {
  it("leaves See N more out for an editor with only a later deadline, so the panel holds nothing and stays hidden", () => {
    const out = panel([line("later", {})], []);
    expect(out).not.toMatch(/See \d+ more/);
    expect(panelSection(out) ?? "").toBe("");
  });

  it("leaves the panel out for a viewer with only a later deadline", () => {
    const out = panel([line("later", {})], [], false);
    expect(out).not.toContain("<section");
    expect(out).not.toMatch(/See \d+ more/);
  });

  it("shows See N more under a deadline that is listed", () => {
    const out = panel([line("soon", { warning: true }), line("later", {})], []);
    expect(out).toContain("Hotel soon becomes non refundable");
    expect(out).toContain("See 1 more");
  });

  it("shows See N more under a check that is listed", () => {
    const out = panel([line("later", {})], [check("0000000000000001")]);
    expect(out).toContain("Worth a look");
    expect(out).toContain("See 1 more");
  });
});
