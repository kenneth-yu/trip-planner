import { describe, expect, it } from "vitest";
import { buildFixtureTrip, USERS, FIXTURE_TODAY_MS } from "@/fixtures/december-trip";
import { CHECK_KINDS, runChecks } from "../checks/checks";
import { recordsDisagreeActions } from "../checks/actions";
import { TIP_KINDS } from "../smarts/kinds";
import { SLEEP_WARNING_KINDS } from "../timeline/sleep-plan";
import { projectTrip } from "../visibility/project";
import { CHECK_DISMISS, HIDDEN_FOR_EVERYONE, HIDDEN_FOR_YOU, SLEEP_DISMISS, TIP_DISMISS, type Dismiss } from "./dismiss";

const WHERE = "src/domain/attention/dismiss.ts";

function expectDismiss(table: string, kind: string, entry: Dismiss | undefined): void {
  const what = `${table}.${kind} has no dismiss. Add it to ${table} in ${WHERE}: the words on its dismiss button (a worded answer for a check, "Got it" for advice to one person) and the line the Hidden group on Deadlines shows under it.`;
  expect(entry?.label.trim(), what).toBeTruthy();
  expect(entry?.hidden.trim(), what).toBeTruthy();
}

describe("every flag the app shows can be dismissed", () => {
  it.each(CHECK_KINDS.map((kind) => [kind]))("check %s has a worded dismiss and hides for everyone on the trip", (kind) => {
    expectDismiss("CHECK_DISMISS", kind, CHECK_DISMISS[kind]);
    expect(CHECK_DISMISS[kind].hidden).toBe(HIDDEN_FOR_EVERYONE);
    expect(CHECK_DISMISS[kind].label).not.toBe("This is fine");
  });

  it.each(TIP_KINDS.map((kind) => [kind]))("tip %s has Got it and hides for that person only", (kind) => {
    expectDismiss("TIP_DISMISS", kind, TIP_DISMISS[kind]);
    expect(TIP_DISMISS[kind]).toEqual({ label: "Got it", hidden: HIDDEN_FOR_YOU });
  });

  it.each(SLEEP_WARNING_KINDS.map((kind) => [kind]))("sleep warning %s has Got it and hides for that person only", (kind) => {
    expectDismiss("SLEEP_DISMISS", kind, SLEEP_DISMISS[kind]);
    expect(SLEEP_DISMISS[kind]).toEqual({ label: "Got it", hidden: HIDDEN_FOR_YOU });
  });

  it("lists no kind that does not exist", () => {
    expect(Object.keys(CHECK_DISMISS).sort()).toEqual([...CHECK_KINDS].sort());
    expect(Object.keys(TIP_DISMISS).sort()).toEqual([...TIP_KINDS].sort());
    expect(Object.keys(SLEEP_DISMISS).sort()).toEqual([...SLEEP_WARNING_KINDS].sort());
  });

  it("the buttons an editor sees use these words, so the table cannot drift from the page", () => {
    const found = runChecks(projectTrip(buildFixtureTrip(), { kind: "member", userId: USERS.kenny.id, homeZone: USERS.kenny.homeZone }), { nowMs: FIXTURE_TODAY_MS });
    expect(found.length).toBeGreaterThan(0);
    for (const f of found) expect(f.actions.dismissLabel, f.kind).toBe(CHECK_DISMISS[f.kind].label);
    expect(recordsDisagreeActions("t", "e").dismissLabel).toBe(CHECK_DISMISS.records_disagree.label);
  });
});
