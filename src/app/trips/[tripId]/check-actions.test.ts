import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Attention } from "@/server/attention";
import type { OpenCheck } from "@/server/services/check-service";
import type { ListedCheck } from "@/domain/checks/actions";
import { AttentionPanel } from "./attention";
import { keepHeld } from "./check-list";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("./deadlines/actions", () => ({ dismissCheckAction: vi.fn(), restoreCheckAction: vi.fn() }));
vi.mock("./smart-actions", () => ({ applyFixAction: vi.fn(), undoFixAction: vi.fn(), hideTipKindAction: vi.fn() }));

const TRIP = "00000000-0000-4000-8300-000000000001";

const check: OpenCheck = {
  key: "city_change_no_transport|a@1|b@2|",
  kind: "city_change_no_transport",
  sentence: "Nothing booked to get from Hong Kong to Shenzhen on Dec 6.",
  question: "How are you getting to Shenzhen?",
  itemIds: ["a", "b"],
  anchor: "0123456789abcdef",
  actions: {
    fixes: [
      { kind: "link", label: "Add a train or bus", href: `/trips/${TRIP}/add?type=transfer&from=Hong+Kong&to=Shenzhen&date=2026-12-06` },
      { kind: "link", label: "Add a flight", href: `/trips/${TRIP}/add?type=flight&from=Hong+Kong&to=Shenzhen&date=2026-12-06` },
    ],
    dismissLabel: "Already sorted",
  },
};

const data = (canEdit: boolean): Attention => ({ deadlines: [], findings: [check], dismissed: [], everyFinding: [check], canEdit, pending: 0, pendingFrom: [], beforeTrip: true, tripStartMs: null });

const panel = (canEdit: boolean) => renderToStaticMarkup(createElement(AttentionPanel, { data: data(canEdit), tripId: TRIP, checks: [check] }));

describe("the trip page Worth a look panel", () => {
  it("shows each check with its question, its fix links and its worded dismiss for an editor", () => {
    const out = panel(true);
    expect(out).toContain("Worth a look");
    expect(out).toContain("Nothing booked to get from Hong Kong to Shenzhen on Dec 6.");
    expect(out).toContain("How are you getting to Shenzhen?");
    expect(out).toMatch(/<a[^>]*href="\/trips\/[^"]*\/add\?type=transfer&amp;from=Hong\+Kong&amp;to=Shenzhen&amp;date=2026-12-06"[^>]*>Add a train or bus<\/a>/);
    expect(out).toContain("Add a flight");
    expect(out).toMatch(/<button[^>]*>Already sorted<\/button>/);
    expect(out).not.toContain("This is fine");
  });

  it("shows a viewer the sentence and nothing to press", () => {
    const out = panel(false);
    expect(out).toContain("Nothing booked to get from Hong Kong to Shenzhen on Dec 6.");
    expect(out).not.toContain("Add a train or bus");
    expect(out).not.toContain("Already sorted");
    expect(out).not.toMatch(/<button/);
  });

  it("keeps See more pointing at the Deadlines page", () => {
    const out = renderToStaticMarkup(createElement(AttentionPanel, { data: data(true), tripId: TRIP, checks: Array.from({ length: 7 }, (_, i) => ({ ...check, anchor: `${i}`.repeat(16) })) }));
    expect(out).toContain(`href="/trips/${TRIP}/deadlines"`);
    expect(out).toContain("See 2 more");
  });
});

describe("a handled check stays in its place until the page lets go of it", () => {
  const listed = (anchor: string): ListedCheck => ({ anchor, sentence: anchor, question: null, actions: { fixes: [], dismissLabel: null } });

  it("keeps a held check where it was when it leaves the new list", () => {
    const shown = [listed("a"), listed("b"), listed("c")];
    expect(keepHeld(shown, [listed("a"), listed("c")], new Set(["b"])).map((c) => c.anchor)).toEqual(["a", "b", "c"]);
  });

  it("drops a check that is not held", () => {
    expect(keepHeld([listed("a"), listed("b")], [listed("a")], new Set()).map((c) => c.anchor)).toEqual(["a"]);
  });

  it("uses the new copy when a held check is still there", () => {
    const next = [{ ...listed("a"), sentence: "new" }];
    expect(keepHeld([listed("a")], next, new Set(["a"]))).toEqual(next);
  });
});
