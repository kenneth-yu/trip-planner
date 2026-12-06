import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Attention } from "@/server/attention";
import { AttentionPage } from "./attention-page";
import { startOf } from "../start-of";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("./actions", () => ({
  dismissCheckAction: vi.fn(),
  restoreCheckAction: vi.fn(),
}));
vi.mock("../smart-actions", () => ({ applyFixAction: vi.fn(), undoFixAction: vi.fn(), hideTipKindAction: vi.fn(), flagAction: vi.fn() }));

const SENTENCE = "Two stays overlap Dec 10 to 13: Cordis 555 Shanghai Street and 'Stay at Total (USD) $1,183.22'.";
const TRIP = "00000000-0000-4000-8300-000000000001";

function data(canEdit: boolean): Attention {
  const finding = {
    key: "overlapping_stays|a@1|b@2|",
    kind: "overlapping_stays" as const,
    sentence: SENTENCE,
    question: "Is one a duplicate?",
    itemIds: ["a", "b"],
    anchor: "0123456789abcdef",
    actions: {
      fixes: [
        { kind: "apply" as const, label: "Delete Stay at Total (USD) $1,183.22", done: "Deleted.", op: { type: "delete" as const, itemId: "b" } },
        { kind: "apply" as const, label: "Delete Cordis", done: "Deleted.", op: { type: "delete" as const, itemId: "a" } },
      ],
      dismissLabel: "Both are right",
    },
  };
  return {
    deadlines: [],
    findings: [finding],
    dismissed: [{ anchor: "fedcba9876543210", sentence: "Nowhere booked for the night of Dec 8 in Shenzhen.", by: "Kenneth", mine: false, on: "Nov 27" }],
    everyFinding: [finding],
    canEdit,
    pending: 0,
    pendingFrom: [],
    beforeTrip: true,
    tripStartMs: null,
  };
}

const html = (canEdit: boolean) => renderToStaticMarkup(createElement(AttentionPage, { data: data(canEdit), tripId: TRIP, flags: [] }));

describe("check controls as rendered", () => {
  it("editors get the question, each fix and the worded dismiss, and Show again on each dismissed one", () => {
    const out = html(true);
    expect(out).toContain("Is one a duplicate?");
    expect(out).toContain("Delete Cordis");
    expect(out).toContain("Both are right");
    expect(out).not.toContain("This is fine");
    expect(out).toContain("Show again");
    expect(out).toContain('id="check-0123456789abcdef"');
  });

  it("viewers get no controls, but still see the check and the folded list", () => {
    const out = html(false);
    expect(out).not.toContain("Both are right");
    expect(out).not.toContain("Delete Cordis");
    expect(out).not.toContain("Show again");
    expect(out).not.toContain("Undo");
    expect(out).toContain("Two stays overlap Dec 10 to 13");
    expect(out).toContain("Hidden (1)");
    expect(out).toContain("Hidden for everyone on this trip.");
    expect(out).toContain("Kenneth, Nov 27");
  });

  it("the accessible name holds the first eight words and nothing after them", () => {
    const label = `Both are right: ${startOf(SENTENCE)}`;
    expect(label).toBe("Both are right: Two stays overlap Dec 10 to 13: Cordis");
    const out = html(true);
    expect(out).toContain(`aria-label="${label}"`);
    expect(out).not.toContain("aria-label=\"Both are right: Two stays overlap Dec 10 to 13: Cordis 555");
  });

  it("the page never prints a finding key", () => {
    expect(html(true)).not.toContain("overlapping_stays|");
  });

  it("a dismisser who has left shows the date with Marked", () => {
    const d = data(true);
    d.dismissed = [{ ...d.dismissed[0], by: null }];
    expect(renderToStaticMarkup(createElement(AttentionPage, { data: d, tripId: TRIP, flags: [] }))).toContain("Marked Nov 27");
  });

  it("folds the person's own hidden tips and warnings into the same Hidden group, each with Show again, even for a viewer", () => {
    const flags = [{ anchor: "00112233aabbccdd", line: "About 3 hours between check-out and leaving. Store your bags?", hidden: "Hidden for you." }];
    const out = renderToStaticMarkup(createElement(AttentionPage, { data: data(false), tripId: TRIP, flags }));
    expect(out).toContain("Hidden (2)");
    expect(out).toContain("Store your bags?");
    expect(out).toContain("Hidden for you.");
    expect(out.match(/Show again/g)).toHaveLength(1);
  });

  it("draws no Hidden group when nothing is hidden", () => {
    const d = data(true);
    d.dismissed = [];
    expect(renderToStaticMarkup(createElement(AttentionPage, { data: d, tripId: TRIP, flags: [] }))).not.toContain("Hidden (");
  });
});
