import { describe, expect, it } from "vitest";
import { arrangeRows, checkSources, rowKey, tipSources, withoutRepeatedTips } from "./rows";

const check = { anchor: "a".repeat(16), kind: "risky_connection", sentence: "Tight: 55 min to change planes at HKG.", itemIds: ["f1", "f2"], why: "Why text", actions: { fixes: [], dismissLabel: "I'll make it" } };
const tip = { anchor: "b".repeat(16), kind: "airport" as const, itemId: "f2", row: "flight" as const, line: "Leave the hotel by noon.", why: "Tip why" };

describe("one line per row", () => {
  it("puts a connection check under the second flight", () => {
    expect(checkSources([check])).toMatchObject([{ itemId: "f2", row: "flight", line: check.sentence }]);
  });

  it("puts a wrong time check under its plan, with its fix and dismiss labels", () => {
    const found = checkSources([{ anchor: "c".repeat(16), kind: "wrong_time", sentence: "Dinner at 6:30am? Did you mean 6:30pm?", itemIds: ["p1"], why: "w", actions: { fixes: [{ kind: "apply", label: "Change to 6:30pm", done: "Changed to 6:30pm.", op: { type: "retime", itemId: "p1", start: { at: "2026-12-09T22:30:00.000Z", zone: "Asia/Hong_Kong" }, end: { at: "2026-12-09T23:30:00.000Z", zone: "Asia/Hong_Kong" } } }], dismissLabel: "That's right" } }]);
    expect(found[0]).toMatchObject({ itemId: "p1", row: "event", actions: { fixes: [{ kind: "apply", label: "Change to 6:30pm", index: 0 }], dismissLabel: "That's right" } });
  });

  it("leaves other kinds of findings out", () => {
    expect(checkSources([{ ...check, kind: "late_arrival" }])).toEqual([]);
  });

  it("shows the check and says Also for the tip on the same row", () => {
    const rows = arrangeRows([...tipSources([tip]), ...checkSources([check])]);
    const row = rows.get(rowKey("f2", "flight"));
    expect(row?.main.source).toBe("check");
    expect(row?.also).toEqual(["Leave the hotel by noon."]);
  });

  it("leaves out the airport tip of a flight an open no-base check already names, and keeps the rest", () => {
    const gap = { kind: "no_base_gap", itemIds: ["s1", "f2"] };
    const bags = { ...tip, anchor: "d".repeat(16), kind: "bags" as const, itemId: "s1", row: "check_out" as const };
    const other = { ...tip, anchor: "e".repeat(16), itemId: "f3" };
    expect(withoutRepeatedTips([tip, bags, other], [gap])).toEqual([bags, other]);
    expect(withoutRepeatedTips([tip], [])).toEqual([tip]);
    expect(withoutRepeatedTips([tip], [{ ...gap, kind: "late_arrival" }])).toEqual([tip]);
  });

  it("keeps different rows apart", () => {
    const rows = arrangeRows(tipSources([tip, { ...tip, anchor: "d".repeat(16), itemId: "s1", row: "check_out", line: "Store bags" }]));
    expect([...rows.keys()].sort()).toEqual(["f2:flight", "s1:check_out"]);
  });
});
